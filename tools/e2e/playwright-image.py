"""Dependabot が更新する Dockerfile から CI のコンテナ参照を出力する。"""

import json
from pathlib import Path
import re
import sys

root = Path(__file__).resolve().parent
version = json.loads((root / "package.json").read_text())["devDependencies"]["playwright"]
pin = re.fullmatch(
    r"FROM (mcr\.microsoft\.com/playwright:v([0-9]+\.[0-9]+\.[0-9]+)-noble@sha256:[a-f0-9]{64})",
    (root / "Dockerfile").read_text().strip(),
)
if not pin or pin[2] != version:
    sys.exit("Playwright と公式 Noble イメージの固定版・digest を確認してください。")
print(f"image={pin[1]}")
