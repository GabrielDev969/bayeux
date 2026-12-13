# Gera, a partir de recursos/icone-escuro.png e icone-claro.png (1024x1024), os ícones do Dock com a
# margem da grade do macOS, o build/icon.icns do pacote (escuro) e os logos pequenos do app web.
# Uso único quando a marca mudar: python3 -I apps/desktop/scripts/gerar-icones.py "$PWD" (precisa do Pillow).
import sys, os, subprocess, tempfile
from PIL import Image
raiz = sys.argv[1]
rec = os.path.join(raiz, 'apps/desktop/recursos')
build = os.path.join(raiz, 'apps/desktop/build')
web = os.path.join(raiz, 'apps/web/public/marca')
os.makedirs(build, exist_ok=True); os.makedirs(web, exist_ok=True)

def com_margem(img, lado=1024, corpo=824):
    # Grade de ícones do macOS: corpo de 824 px centrado num quadro de 1024 transparente.
    caixa = img.getbbox()
    recorte = img.crop(caixa)
    recorte.thumbnail((corpo, corpo), Image.LANCZOS)
    quadro = Image.new('RGBA', (lado, lado), (0, 0, 0, 0))
    quadro.paste(recorte, ((lado - recorte.width) // 2, (lado - recorte.height) // 2), recorte)
    return quadro

for tema in ('escuro', 'claro'):
    img = Image.open(os.path.join(rec, f'icone-{tema}.png')).convert('RGBA')
    dock = com_margem(img)
    dock.save(os.path.join(rec, f'dock-{tema}.png'), optimize=True)
    logo = img.crop(img.getbbox()); logo.thumbnail((96, 96), Image.LANCZOS)
    logo.save(os.path.join(web, f'icone-{tema}.png'), optimize=True)
    if tema == 'escuro':
        with tempfile.TemporaryDirectory() as d:
            iconset = os.path.join(d, 'icon.iconset'); os.makedirs(iconset)
            for t in (16, 32, 128, 256, 512):
                dock.resize((t, t), Image.LANCZOS).save(os.path.join(iconset, f'icon_{t}x{t}.png'))
                dock.resize((t * 2, t * 2), Image.LANCZOS).save(os.path.join(iconset, f'icon_{t}x{t}@2x.png'))
            subprocess.run(['iconutil', '-c', 'icns', iconset, '-o', os.path.join(build, 'icon.icns')], check=True)

print('ok')
