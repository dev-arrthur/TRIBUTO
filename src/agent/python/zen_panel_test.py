"""Teste manual de leitura do Novo ZEN para o painel local."""
import re

import zen


_UNAVAILABLE = "Não foi possível consultar o Novo ZEN. Confira a origem HTTPS da API, o certificado e a conexão deste computador."
_MESSAGES = {
    "ZEN_UNAUTHORIZED": "O Novo ZEN recusou o token. Confira se ele está vigente e pertence a este escritório.",
    "ZEN_FORBIDDEN": "O Novo ZEN negou a consulta. Verifique se o token tem permissão de leitura de empresas.",
    "ZEN_RATE_LIMIT": "O Novo ZEN limitou as consultas. Aguarde antes de testar novamente.",
    "ZEN_COMPANY_NOT_FOUND": "O Novo ZEN respondeu, mas não localizou a empresa. Confira o CNPJ e o acesso do escritório.",
    "ZEN_COMPANY_AMBIGUOUS": "O Novo ZEN retornou mais de um cadastro para o CNPJ. Confira os cadastros no escritório.",
    "ZEN_SCOPE_MISMATCH": "O cadastro devolvido pelo Novo ZEN não corresponde ao CNPJ informado. Confira o filtro de empresas nesta API.",
    "ZEN_INVALID_RESPONSE": "A resposta não corresponde à consulta cadastral do Novo ZEN. Confira se o endereço é o da API v2 do escritório.",
    "ZEN_API_UNAVAILABLE": _UNAVAILABLE,
}


def check_zen_connection(origin, token, cnpj=None):
    """Retorna (sucesso, mensagem pública) após uma consulta explícita, sem enviar eventos à Central."""
    try:
        origin = zen.validate_origin(origin)
    except zen.ZenError:
        return False, "Informe a origem HTTPS confirmada da API do Novo ZEN, sem caminho ou parâmetros."
    try:
        token = zen.validate_token(token)
    except zen.ZenError:
        return False, "Cole apenas o token JWT do Novo ZEN, com três partes separadas por pontos."
    cnpj = cnpj.strip() if isinstance(cnpj, str) else cnpj
    if cnpj is None or cnpj == "":
        return False, "Informe o CNPJ de uma empresa do escritório para testar a consulta ao Novo ZEN."
    if not isinstance(cnpj, str) or not re.fullmatch(r"(?:[0-9]{14}|[0-9]{2}\.[0-9]{3}\.[0-9]{3}/[0-9]{4}-[0-9]{2})", cnpj):
        return False, "Confira o CNPJ de teste. Use os 14 dígitos, com ou sem a máscara habitual."
    try:
        zen.lookup_company(origin, token, re.sub(r"[./-]", "", cnpj))
    except zen.ZenError as error:
        return False, _MESSAGES.get(error.code, _UNAVAILABLE)
    except Exception:
        # This is the panel's public boundary. OS/TLS errors can contain local details.
        return False, _UNAVAILABLE
    return True, "Consulta concluída. O Novo ZEN confirmou o cadastro da empresa informada."
