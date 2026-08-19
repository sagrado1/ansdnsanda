"""
Exemplo de como o SEU sistema/software deve validar a key do usuario
contra o servidor Smooth Key System.

Fluxo:
1. O usuario digita a key (ex: Smooth-ABCDEFGH123456) no seu programa.
2. O programa gera/le um HWID unico da maquina (exemplo abaixo).
3. O programa chama POST /api/verify com {key, hwid}.
4. Se valid=true, libera o acesso. Caso contrario, bloqueia.
"""

import hashlib
import platform
import subprocess
import requests

API_URL = "https://SEU-PROJETO.up.railway.app/api/verify"  # troque pela URL do seu deploy


def get_hwid() -> str:
    """
    Gera um identificador razoavelmente estavel da maquina.
    Combina informacoes do SO + numero de serie da placa-mae (Windows)
    e aplica um hash para nao expor dados sensiveis diretamente.
    """
    parts = [platform.node(), platform.system(), platform.machine()]

    if platform.system() == "Windows":
        try:
            out = subprocess.check_output(
                "wmic csproduct get uuid", shell=True
            ).decode(errors="ignore")
            uuid_line = [l.strip() for l in out.splitlines() if l.strip() and "UUID" not in l]
            if uuid_line:
                parts.append(uuid_line[0])
        except Exception:
            pass

    raw = "|".join(parts)
    return hashlib.sha256(raw.encode()).hexdigest()


def verify_license(key: str) -> dict:
    hwid = get_hwid()
    try:
        resp = requests.post(API_URL, json={"key": key, "hwid": hwid}, timeout=10)
        return resp.json()
    except Exception as e:
        return {"valid": False, "reason": f"connection_error: {e}"}


if __name__ == "__main__":
    key = input("Digite sua key: ").strip()
    result = verify_license(key)

    if result.get("valid"):
        print("Licenca valida! Acesso liberado.")
    else:
        print(f"Licenca invalida. Motivo: {result.get('reason')}")
