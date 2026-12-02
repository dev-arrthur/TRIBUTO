"""Configuração local dos conectores Desktop e Novo ZEN pelo painel do agente."""
from dataclasses import dataclass
import json
import os
from pathlib import Path
import re
from threading import RLock
from urllib.parse import urlsplit

from local_panel import PanelInputError
from questor_desktop import Desktop, QuestorError
from questor_runner import _contains_secret, load_questor_config
from windows_agent import atomic_file, secret_key, write_json
import zen
import zen_legacy
from zen_panel_test import check_zen_connection


DESKTOP_KEY = "QUESTOR_DESKTOP_TOKEN"
QUERY_KEYS = {"source", "action", "companyFilter", "fields", "filters", "issuedAtFormat",
              "decimalSeparator", "orderBy", "statusValues"}
DESKTOP_ERRORS = {
    "QUESTOR_DESKTOP_ACCESS_DENIED": "O nWeb recusou o acesso. Confira o TokenApi e suas permissões de consulta.",
    "QUESTOR_DESKTOP_ACTION_NOT_FOUND": "Uma consulta mapeada não foi encontrada no catálogo do nWeb.",
    "QUESTOR_DESKTOP_ACTION_NOT_READ_ONLY": "Selecione uma consulta de leitura no catálogo do nWeb.",
    "QUESTOR_DESKTOP_RATE_LIMITED": "O nWeb limitou as consultas. Aguarde antes de testar novamente.",
    "QUESTOR_DESKTOP_TIMEOUT": "O nWeb demorou a responder. Confira a conexão e tente novamente.",
    "QUESTOR_DESKTOP_UNAVAILABLE": "Não foi possível acessar o nWeb. Confira o endereço e a conexão deste computador.",
    "QUESTOR_DESKTOP_INVALID_RESPONSE": "O endereço respondeu com um catálogo inválido. Confira se ele pertence ao nWeb.",
    "QUESTOR_DESKTOP_NOT_CONFIGURED": "Informe um TokenApi válido para este endereço do nWeb.",
}


def effective_desktop_path(directory, config_path):
    """Uma instalação antiga continua usando o JSON do ZIP até o primeiro ajuste local."""
    override = Path(directory) / "questor.json"
    return (override if override.is_file() else Path(config_path)).resolve()


def zen_adapter(profile):
    if profile == "zen":
        return zen
    if profile == "zen_legacy":
        return zen_legacy
    raise ValueError("Perfil ZEN inválido.")


def _origin(value, profile):
    if not isinstance(value, str) or len(value) > 512 or not value.isascii() or re.search(r"[\x00-\x20\x7f\\?#@]", value):
        raise PanelInputError("Informe o endereço da API sem espaços, caminho, parâmetros ou credenciais.")
    if profile in ("zen", "zen_legacy"):
        try:
            return zen_adapter(profile).validate_origin(value)
        except (zen.ZenError, zen_legacy.ZenLegacyError):
            raise PanelInputError("Informe a origem HTTPS confirmada pelo escritório, sem caminho ou parâmetros.") from None
    try:
        url = urlsplit(value)
        if (url.scheme in ("http", "https") and url.path in ("", "/") and url.hostname
                and (url.port is None or url.port > 0)
                and re.fullmatch(r"(?:[A-Za-z0-9.-]+|\[[0-9a-fA-F:]+\])(?::[0-9]{1,5})?", url.netloc)):
            # O cofre legado vincula a credencial à grafia exata desta origem, sem barra final.
            return value.rstrip("/")
    except ValueError:
        pass
    raise PanelInputError("Informe o endereço HTTP ou HTTPS do nWeb, sem caminho ou parâmetros.")


def _authority(origin):
    url = urlsplit(origin)
    return url.scheme, url.hostname, url.port or (443 if url.scheme == "https" else 80)


def _env_key(value):
    if value is not None and (not isinstance(value, str) or not re.fullmatch(r"QUESTOR_[A-Z0-9_]{1,72}", value)
                              or value.startswith("QUESTOR_ZEN")):
        raise PanelInputError("Use uma variável QUESTOR_ exclusiva para o TokenApi do nWeb.")
    return value


def _boolean(data, name, default):
    value = data.get(name, default)
    if type(value) is not bool:
        raise PanelInputError("Confira as opções de acesso do nWeb.")
    return value


def _checked_queries(queries):
    try:
        if (isinstance(queries, list) and len(queries) <= 16 and not _contains_secret(queries)
                and all(isinstance(q, dict) and q.keys() <= QUERY_KEYS for q in queries)):
            json.dumps(queries, allow_nan=False)
            return queries
    except (ValueError, TypeError, RecursionError):
        pass
    raise PanelInputError("Informe uma lista de mapeamentos de consulta válidos, sem credenciais.")


@dataclass
class _Settings:
    origin: str
    key: str | None
    origin_locked: bool
    env_token: str | None
    config: dict


@dataclass
class _Prepared:
    origin: str
    token: str | None
    supplied: bool
    changed_config: dict | None
    adapter: Desktop | None = None


class PanelController:
    def __init__(self, package, directory, store, config_path, runtime_status, on_saved, central_call=None):
        self.package = package
        self.profile = package.get("profile", "desktop")
        if self.profile not in ("desktop", "zen", "zen_legacy"):
            raise PanelInputError("Perfil de agente desconhecido.")
        self.directory = Path(directory)
        self.config_path = config_path
        self.store = store
        self.central_call = central_call
        self.runtime_status = runtime_status
        self.on_saved = on_saved
        self.lock = RLock()

    def _settings(self):
        if self.profile == "desktop":
            try:
                config = load_questor_config(effective_desktop_path(self.directory, self.config_path))
            except QuestorError:
                raise PanelInputError("Não foi possível carregar questor.json. Confira o arquivo desta instalação.") from None
            desktop = config["desktop"]
            origin = _origin(desktop.get("baseUrl"), self.profile)
            key = _env_key(desktop.get("tokenEnv", DESKTOP_KEY))
            env_token = os.environ.get(key or DESKTOP_KEY) or None
            return _Settings(origin, key, bool(env_token), env_token, config)
        prefix = "QUESTOR_" + self.profile.upper()
        env_origin = os.environ.get(prefix + "_API_ORIGIN")
        conf = self.directory / (self.profile + ".json")
        try:
            origin = env_origin or ""
            if not origin and conf.exists():
                origin = json.loads(conf.read_text("utf-8"))["apiOrigin"]
        except (OSError, ValueError, TypeError, KeyError):
            raise PanelInputError("Não foi possível carregar " + conf.name + ". Confira o arquivo desta instalação.") from None
        if origin:
            origin = _origin(origin, self.profile)
        token_key = prefix + "_TOKEN"
        env_token = os.environ.get(token_key) if env_origin else None
        return _Settings(origin, token_key, bool(env_origin), env_token, {})

    def _stored(self, origin):
        try:
            return self.store.get(secret_key(self.profile, origin)) if origin else None
        except Exception:
            raise PanelInputError("O Windows não conseguiu abrir a credencial protegida desta instalação.") from None

    def state(self):
        with self.lock:
            settings = self._settings()
            token = settings.env_token or (self._stored(settings.origin) if settings.key else None)
            state = {"profile": self.profile, "name": self.package.get("name", ""),
                     "agentId": self.package["agentId"], "origin": settings.origin,
                     "centralUrl": self.package["apiBaseUrl"].rstrip("/") + "/setor/tecnologia?painel=agentes-gerenciar",
                     "hasToken": bool(token), "originLocked": settings.origin_locked, "tokenLocked": bool(settings.env_token)}
            if self.profile == "desktop":
                desktop = settings.config["desktop"]
                state.update(queries=_checked_queries(desktop.get("queries", [])), tokenRequired=settings.key is not None,
                             allowPrivateHttp=desktop.get("allowPrivateHttp") is True,
                             authModeLocked=bool(settings.key and settings.env_token))
            runtime = self.runtime_status()
            for key in ("version", "centralStatus", "lastHeartbeat", "lastQuery", "centralCode", "authorizedJobs", "lastQueryStatus"):
                state[key] = runtime.get(key)
            if self.profile == "zen_legacy":
                state["xmlArchivePath"] = str(self.directory / "XML-Questor")
                for key in ("authorizedFiscalJobs", "authorizedRegistrationJobs", "lastFiscalQuery", "lastFiscalQueryStatus"):
                    state[key] = runtime.get(key)
            return state

    def archived_xml(self, payload, download=False):
        from zen_fiscal_archive import XmlArchive
        from zen_fiscal_docs import ZenFiscalDocumentError

        if self.profile != "zen_legacy" or not self.central_call:
            raise PanelInputError("A consulta de XML está disponível no agente ZEN antigo conectado.")
        company, source, competence = (payload.get(key) for key in ("companyCnpj", "source", "competence"))
        if (not isinstance(company, str) or not re.fullmatch(r"[0-9]{14}", company)
                or source not in ("NFE", "NFCE", "CTE", "NFSE") or not isinstance(competence, str)
                or not re.fullmatch(r"[0-9]{4}-(0[1-9]|1[0-2])", competence)):
            raise PanelInputError("Informe CNPJ, modelo e competência válidos.")
        page, digest = payload.get("page", 1), payload.get("id")
        if type(page) is not int or not 1 <= page <= 1_000_000 or (
                download and (not isinstance(digest, str) or not re.fullmatch(r"[a-f0-9]{64}", digest))):
            raise PanelInputError("Página ou arquivo inválido.")
        try:
            result = self.central_call("/v1/agent/questor/jobs?provider=zen_legacy&companyCnpj=" + company + "&source=" + source)
        except Exception:
            raise PanelInputError("A Central precisa estar acessível para confirmar o vínculo desta empresa.") from None
        if not any(job.get("companyCnpj") == company and job.get("source") == source
                   and job.get("provider") == "zen_legacy" and job.get("enabled") is True for job in result["jobs"]):
            raise PanelInputError("A Central não confirmou o vínculo deste CNPJ e modelo com este agente.")
        with self.lock:
            archive = XmlArchive(self.directory, self._settings().origin)
        try:
            if download:
                return archive.download_verified(company, source, competence, digest)
            return archive.list_verified(company, source, competence, page)
        except (OSError, ValueError, ZenFiscalDocumentError):
            raise PanelInputError("O XML não está disponível ou não passou na conferência do arquivo local.") from None

    def _prepare(self, payload):
        if not isinstance(payload, dict):
            raise PanelInputError("Envie a configuração do conector.")
        settings = self._settings()
        key = settings.key
        origin = _origin(payload.get("origin", settings.origin), self.profile)
        # A mesma origem pode chegar do navegador com maiúsculas normalizadas ou sem porta padrão.
        # Mantenha a grafia usada pelo agente para localizar o segredo protegido existente.
        if settings.origin and _authority(settings.origin) == _authority(origin):
            origin = settings.origin
        if settings.origin_locked and settings.origin != origin:
            raise PanelInputError("O ambiente deste agente define o endereço da API. Mantenha a origem configurada.")
        supplied = payload.get("token", "")
        if not isinstance(supplied, str):
            raise PanelInputError("Informe a credencial como texto.")
        if settings.env_token and supplied:
            raise PanelInputError("O ambiente deste agente já fornece o token.")
        if self.profile == "desktop":
            desktop = dict(settings.config["desktop"])
            required = _boolean(payload, "tokenRequired", key is not None)
            if settings.env_token and key and not required:
                raise PanelInputError("O ambiente deste agente define a autenticação do nWeb.")
            key = (key or DESKTOP_KEY) if required else None
            if not key and supplied:
                raise PanelInputError("Ative o TokenApi para guardar uma credencial do nWeb.")
            private = _boolean(payload, "allowPrivateHttp", desktop.get("allowPrivateHttp", False))
            queries = _checked_queries(payload.get("queries", desktop.get("queries", [])))
            if origin != settings.origin:
                desktop["baseUrl"] = origin
            if key != settings.key:
                desktop["tokenEnv"] = key
            if private != desktop.get("allowPrivateHttp", False):
                desktop["allowPrivateHttp"] = private
            if queries != desktop.get("queries", []):
                desktop["queries"] = queries
        token = None
        if key:
            # O token anterior só se aplica à origem que o operador está editando.
            token = settings.env_token or supplied or (self._stored(origin) if origin == settings.origin else None)
            if not token:
                raise PanelInputError("Informe o token deste endereço para continuar.")
        if self.profile in ("zen", "zen_legacy"):
            try:
                zen_adapter(self.profile).validate_token(token)
            except (zen.ZenError, zen_legacy.ZenLegacyError):
                if self.profile == "zen":
                    raise PanelInputError("Informe um token JWT do Novo ZEN com três partes separadas por pontos.") from None
                raise PanelInputError("Informe o Token API Questor Zen emitido pelo escritório.") from None
            changed = {"apiOrigin": origin} if origin != settings.origin else None
            return _Prepared(origin, token, bool(supplied), changed)
        try:
            adapter = Desktop(desktop, env={key: token} if key else {})
        except (QuestorError, TypeError, ValueError, RecursionError) as exc:
            message = DESKTOP_ERRORS.get(getattr(exc, "code", None))
            raise PanelInputError(message or "Confira os mapeamentos e as opções de acesso. O nWeb exige HTTPS fora da rede privada e TokenApi fora deste computador.") from None
        needs_override = not (self.directory / "questor.json").is_file()
        changed = {**settings.config, "desktop": desktop} if needs_override or desktop != settings.config["desktop"] else None
        return _Prepared(origin, token, bool(supplied), changed, adapter)

    def save(self, payload):
        with self.lock:
            prepared = self._prepare(payload)
            filename = "questor.json" if self.profile == "desktop" else self.profile + ".json"
            path = self.directory / filename
            previous = None
            if prepared.changed_config is not None:
                try:
                    if path.exists():
                        previous = path.read_bytes()
                    write_json(path, prepared.changed_config)
                except Exception:
                    raise PanelInputError("Não foi possível gravar a configuração nesta pasta. A credencial foi preservada.") from None
            if prepared.supplied:
                try:
                    self.store.put(secret_key(self.profile, prepared.origin), prepared.token)
                except Exception:
                    if prepared.changed_config is not None:
                        try:
                            if previous is None:
                                path.unlink()
                            else:
                                atomic_file(path, previous)
                        except OSError:
                            raise PanelInputError("O cofre não guardou o token e a restauração do arquivo falhou. Revise o endereço antes de tentar novamente.") from None
                    raise PanelInputError("O Windows não conseguiu guardar a credencial. A configuração anterior foi preservada.") from None
        if prepared.changed_config is not None or prepared.supplied:
            self.on_saved()
        return {"message": "Configuração salva para esta instalação."}

    def test(self, payload):
        with self.lock:
            prepared = self._prepare(payload)
        if self.profile in ("zen", "zen_legacy"):
            check = check_zen_connection if self.profile == "zen" else zen_legacy.check_zen_legacy_connection
            ok, message = check(prepared.origin, prepared.token, payload.get("cnpj"))
            if not ok:
                raise PanelInputError(message)
            return {"message": message}
        try:
            catalog = prepared.adapter.discover()
        except QuestorError as exc:
            raise PanelInputError(DESKTOP_ERRORS.get(exc.code, "Não foi possível ler o catálogo de consultas do nWeb.")) from None
        return {"message": "Conexão confirmada pela leitura do catálogo do nWeb.",
                "actions": catalog["actions"], "queries": catalog["queries"]}
