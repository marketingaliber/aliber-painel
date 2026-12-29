# Ícone do Aliber Painel: "A" vermelho da logo da Aliber sobre 4 quadradinhos pretos, fundo #4c4e5c.
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
src = np.array(Image.open('/mnt/user-data/uploads/afd0edc4-image.png').convert('RGB')).astype(int)
r, g, b = src[..., 0], src[..., 1], src[..., 2]
alfa = np.clip(((r - np.maximum(g, b)) - 40) * 255 / 120, 0, 255)
alfa[230:, :] = 0; alfa[:, 260:] = 0                    # só o "A" (tira o resto da logo)
ys, xs = np.where(alfa > 10)
y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
# cor do A: o vermelho da logo (média dos pixels bem vermelhos)
forte = alfa > 200
cor = tuple(int(src[..., i][forte].mean()) for i in range(3))
print("vermelho da logo:", '#%02x%02x%02x' % cor, "caixa do A:", x0, x1, y0, y1)
A = np.zeros((y1 - y0, x1 - x0, 4), np.uint8)
A[..., 0], A[..., 1], A[..., 2] = cor
A[..., 3] = alfa[y0:y1, x0:x1].astype(np.uint8)
A = Image.fromarray(A, 'RGBA')

T = 1024
ic = Image.new('RGBA', (T, T), (0, 0, 0, 0))
d = ImageDraw.Draw(ic)
d.rounded_rectangle([0, 0, T - 1, T - 1], radius=200, fill='#4c4e5c')
# 4 quadradinhos pretos (2x2) no centro
lado, vao = 300, 44
tot = 2 * lado + vao
ox, oy = (T - tot) // 2, (T - tot) // 2 + 20
for i in range(2):
    for j in range(2):
        x, y = ox + j * (lado + vao), oy + i * (lado + vao)
        d.rounded_rectangle([x, y, x + lado, y + lado], radius=48, fill='#000000')
# A por cima, grande, centralizado; contorno fino da cor do fundo para destacar do preto
alt = 760
esc = alt / A.height
A = A.resize((int(A.width * esc), alt), Image.LANCZOS)
ax, ay = (T - A.width) // 2 + 10, (T - A.height) // 2 + 20
contorno = A.split()[3].filter(ImageFilter.MaxFilter(25))
borda = Image.new('RGBA', A.size, (0x4c, 0x4e, 0x5c, 255)); borda.putalpha(contorno)
ic.alpha_composite(borda, (ax, ay))
ic.alpha_composite(A, (ax, ay))
ic.save('icone-1024.png')
for s in (512, 256, 192, 64, 32, 16):
    ic.resize((s, s), Image.LANCZOS).save(f'icone-{s}.png')
ic.resize((256, 256), Image.LANCZOS).save('icon.ico', sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
# folha de conferência
f = Image.new('RGB', (760, 300), '#ffffff')
x = 10
for s in (256, 128, 64, 32, 16):
    f.paste(ic.resize((s, s), Image.LANCZOS), (x, 20), ic.resize((s, s), Image.LANCZOS)); x += s + 20
f.save('conferir.png')
