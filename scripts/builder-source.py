"""在构建机固定并校验官方 LangGraph Builder，原始文件只保存在本地缓存。"""
from hashlib import sha256
from pathlib import Path
import http.client
import os
import socket
import sys
import tarfile
import tempfile

REV = "86bab4bd5fbb8986f7390266f4799affc1c18921"
DIGEST = "02c561b5231d45fdf96746b060d681270d560310df86853cb748a7533a9f8dde"
BASE = Path(__file__).resolve().parent.parent / ".local" / "vendor" / ("langgraph-builder-" + REV)
SOURCE = BASE / "src"
ARCHIVE = BASE / "source.tar.gz"


def fetch():
    # WSL 经 VPN 访问 GitHub 时减少 TCP 分段长度，只影响本次下载。
    conn = http.client.HTTPSConnection("codeload.github.com", timeout=35)
    def connect(addr, *args, **kwargs):
        sock = socket.socket(socket.AF_INET)
        sock.settimeout(35)
        if hasattr(socket, "TCP_MAXSEG"):
            sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_MAXSEG, 1100)
        sock.connect(addr)
        return sock

    conn._create_connection = connect
    try:
        conn.request("GET", "/langchain-ai/langgraph-builder/tar.gz/" + REV,
                     headers={"User-Agent": "Awareness-Builder-Installer"})
        response = conn.getresponse()
        if response.status != 200:
            raise RuntimeError(f"获取 Builder 失败，HTTP {response.status}")
        return response.read(8 * 1024 * 1024)
    finally:
        conn.close()


def atomic_write(target, data):
    if target.exists() and target.read_bytes() == data:
        return
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as f:
        f.write(data)
    os.replace(f.name, target)


def main():
    local = Path(os.environ.get("AWARENESS_BUILDER_ARCHIVE", ARCHIVE))
    data = local.read_bytes() if local.is_file() else fetch()
    if sha256(data).hexdigest() != DIGEST:
        sys.exit("LangGraph Builder 校验失败，请核实 AWARENESS_BUILDER_ARCHIVE 或重新获取缓存")
    atomic_write(ARCHIVE, data)
    with tarfile.open(ARCHIVE, "r:gz") as archive:
        for item in archive:
            if not item.isfile():
                continue
            relative = Path(item.name).relative_to("langgraph-builder-" + REV)
            if ".." in relative.parts or relative.is_absolute():
                raise RuntimeError("无效源码路径")
            if relative.parts[0] == "src" or relative.name in ("README.md", "package.json"):
                atomic_write(BASE / relative, archive.extractfile(item).read())
    print(SOURCE)


if __name__ == "__main__":
    main()
