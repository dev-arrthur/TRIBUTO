"""Integração local do agente com o perfil do Windows e o Agendador de Tarefas."""
import base64
import contextlib
import csv
import ctypes
from ctypes import wintypes
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET


class SetupError(RuntimeError):
    """Mensagem local que pode ser apresentada ao operador sem expor credenciais."""


class AlreadyRunning(SetupError):
    """Outro processo detém a trava desta instalação."""


def atomic_file(path, data):
    path = Path(path)
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(dir=path.parent, prefix=path.name + ".", suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        Path(temporary).unlink(missing_ok=True)


def write_json(path, value):
    atomic_file(path, json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))


def secret_key(product, origin):
    return product + "-" + hashlib.sha256(origin.rstrip("/").encode("utf-8")).hexdigest()[:20]


def state_directory(agent_id, origin):
    base = os.environ.get("LOCALAPPDATA") if os.name == "nt" else Path.home() / ".local" / "state"
    if not base:
        raise SetupError("O Windows não disponibilizou a pasta LocalAppData da conta.")
    authority = hashlib.sha256(origin.encode("ascii")).hexdigest()[:16]
    result = Path(base) / "Maximum" / "TRIBUTO" / authority / agent_id
    result.mkdir(mode=0o700, parents=True, exist_ok=True)
    return result


class _Blob(ctypes.Structure):
    _fields_ = [("cbData", wintypes.DWORD), ("pbData", ctypes.POINTER(ctypes.c_ubyte))]


def _blob(data):
    buffer = (ctypes.c_ubyte * len(data)).from_buffer_copy(data)
    return _Blob(len(data), buffer)


def _dpapi(data, entropy, encrypt):
    if os.name != "nt":
        raise SetupError("O armazenamento DPAPI requer Windows. Use uma credencial fornecida pelo ambiente.")
    crypt = ctypes.WinDLL("crypt32", use_last_error=True)
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    value, extra, result = _blob(data), _blob(entropy), _Blob()
    function = crypt.CryptProtectData if encrypt else crypt.CryptUnprotectData
    pointer = ctypes.POINTER(_Blob)
    function.argtypes = [pointer, ctypes.c_void_p, pointer, ctypes.c_void_p, ctypes.c_void_p, wintypes.DWORD, pointer]
    function.restype = wintypes.BOOL
    kernel.LocalFree.argtypes = [wintypes.HLOCAL]
    kernel.LocalFree.restype = wintypes.HLOCAL
    if not function(ctypes.byref(value), None, ctypes.byref(extra), None, None, 1, ctypes.byref(result)):
        raise SetupError("Falha na proteção local. Use a mesma conta Windows que ativou este pacote.")
    try:
        return ctypes.string_at(result.pbData, result.cbData)
    finally:
        kernel.LocalFree(ctypes.cast(result.pbData, wintypes.HLOCAL))


class SecretStore:
    def __init__(self, directory, binding):
        self.directory = directory
        self.binding = binding

    def get(self, name):
        target = self.directory / (name + ".dpapi")
        try:
            data = target.read_bytes()
        except FileNotFoundError:
            return None
        return _dpapi(base64.b64decode(data, validate=True), (self.binding + name).encode("utf-8"), False).decode("utf-8")

    def put(self, name, value):
        data = _dpapi(value.encode("utf-8"), (self.binding + name).encode("utf-8"), True)
        atomic_file(self.directory / (name + ".dpapi"), base64.b64encode(data))


@contextlib.contextmanager
def single_instance(directory):
    with (directory / "agente.lock").open("a+b") as handle:
        handle.seek(0)
        try:
            if os.name == "nt":
                import msvcrt
                msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise AlreadyRunning("Este agente já está em execução nesta conta.") from None
        except PermissionError as error:
            # msvcrt reports lock contention with EACCES instead of EAGAIN.
            if os.name == "nt":
                raise AlreadyRunning("Este agente já está em execução nesta conta.") from error
            raise
        yield


def scheduled_task(agent_id, script, remove=False):
    if os.name != "nt":
        raise SetupError("A inicialização automática exige Windows.")
    system = Path(os.environ["SystemRoot"]) / "System32"
    name = "Maximum TRIBUTO " + agent_id
    scheduler = str(system / "schtasks.exe")
    if remove:
        subprocess.run([scheduler, "/Delete", "/TN", name, "/F"], check=True)
        return
    identity = subprocess.check_output([str(system / "whoami.exe"), "/user", "/fo", "csv", "/nh"])
    sid = next(csv.reader(io.StringIO(identity.decode("ascii", "replace"))))[-1]
    if not sid.startswith("S-1-"):
        raise SetupError("Não foi possível identificar a conta Windows.")
    task = ET.Element("Task", version="1.2", xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task")
    trigger = ET.SubElement(ET.SubElement(task, "Triggers"), "LogonTrigger")
    ET.SubElement(trigger, "Enabled").text = "true"
    ET.SubElement(trigger, "UserId").text = sid
    principal = ET.SubElement(ET.SubElement(task, "Principals"), "Principal", id="Autor")
    ET.SubElement(principal, "UserId").text = sid
    ET.SubElement(principal, "LogonType").text = "InteractiveToken"
    ET.SubElement(principal, "RunLevel").text = "LeastPrivilege"
    settings = ET.SubElement(task, "Settings")
    for key, val in [("MultipleInstancesPolicy", "IgnoreNew"), ("DisallowStartIfOnBatteries", "false"),
                     ("StopIfGoingOnBatteries", "false"), ("StartWhenAvailable", "true"), ("ExecutionTimeLimit", "PT0S")]:
        ET.SubElement(settings, key).text = val
    restart = ET.SubElement(settings, "RestartOnFailure")
    ET.SubElement(restart, "Interval").text = "PT1M"
    ET.SubElement(restart, "Count").text = "3"
    execute = ET.SubElement(ET.SubElement(task, "Actions", Context="Autor"), "Exec")
    pythonw = Path(sys.executable).with_name("pythonw.exe")
    ET.SubElement(execute, "Command").text = str(pythonw if pythonw.exists() else Path(sys.executable))
    ET.SubElement(execute, "Arguments").text = subprocess.list2cmdline(["-E", "-s", "-B", str(script), "iniciar", "--background"])
    ET.SubElement(execute, "WorkingDirectory").text = str(script.parent)
    with tempfile.TemporaryDirectory() as folder:
        xml = Path(folder) / "tarefa.xml"
        ET.ElementTree(task).write(xml, encoding="utf-16", xml_declaration=True)
        subprocess.run([scheduler, "/Create", "/TN", name, "/XML", str(xml), "/F"], check=True)
    subprocess.run([scheduler, "/Run", "/TN", name], check=True)
