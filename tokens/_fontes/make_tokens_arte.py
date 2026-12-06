"""Gera tokens a partir de artes pintadas (Pinterest), com o aro do tema do andar.
256 px por quadrado do grid: 1 -> 256, 2 -> 512.

Uso: python make_tokens_arte.py <andar> <pasta das artes> <pasta de saída>
     python make_tokens_arte.py 5 caminho/das/artes tokens/andar-5

Cada token é descrito em TOKENS[andar]: slug (nome do arquivo da arte, sem extensão),
nome, tamanho no Foundry, tipo (normal/boss) e o recorte (cx, cy, z):
cx, cy = centro do recorte em fração da imagem; z = lado do recorte em fração do menor lado."""
import math, os, sys, json, glob
from PIL import Image, ImageDraw, ImageFilter, ImageEnhance

W = 1024
PAD = 30

# ---------- temas ----------
def galeria_pattern(gd):
    for x in range(0, W, 112):
        gd.line([(x, 0), (x, W)], fill=(185, 205, 255, 16), width=3)

def galeria_seal(rd, light, dark):
    rd.ellipse([W / 2 - 46, 8, W / 2 + 46, 100], fill=dark + (255,), outline=light + (255,), width=6)
    rd.polygon([(W / 2, 22), (W / 2 + 20, 60), (W / 2 - 20, 60)], fill=light + (255,))
    rd.ellipse([W / 2 - 21, 46, W / 2 + 21, 86], fill=light + (255,))

def tabuleiro_pattern(gd):
    pass

def tabuleiro_seal(rd, light, dark):
    """Andar 5: o olho (Pavor)."""
    rd.ellipse([W / 2 - 50, 6, W / 2 + 50, 104], fill=dark + (255,), outline=light + (255,), width=6)
    rd.chord([W / 2 - 34, 30, W / 2 + 34, 92], 200, 340, fill=light + (255,))
    rd.chord([W / 2 - 34, 18, W / 2 + 34, 80], 20, 160, fill=light + (255,))
    rd.ellipse([W / 2 - 13, 42, W / 2 + 13, 68], fill=dark + (255,))

THEMES = {
    4: {"ring": [(226, 236, 255), (132, 160, 212), (44, 58, 98), (8, 12, 26)],
        "boss": [(250, 236, 196), (206, 178, 112), (104, 82, 40), (30, 20, 8)],
        "seal": galeria_seal},
    # aro de bronze escurecido; o boss ganha o violeta do Vazio
    5: {"ring": [(226, 206, 170), (150, 120, 80), (60, 44, 26), (14, 10, 6)],
        "boss": [(226, 196, 255), (150, 104, 210), (58, 30, 96), (16, 6, 30)],
        "seal": tabuleiro_seal},
}

T = lambda slug, nome, size=1, kind="normal", cx=0.5, cy=0.4, z=0.9: dict(slug=slug, nome=nome, size=size, kind=kind, cx=cx, cy=cy, z=z)
TOKENS = {
    4: [T("espirito-do-orgulho", "Espírito do Orgulho", 2, "boss", cy=0.5, z=1),
        T("espirito-da-ira", "Espírito da Ira", 2, "boss"),
        T("espirito-da-fome", "Espírito da Fome"),
        T("espirito-do-desejo", "Espírito do Desejo"),
        T("espirito-da-preguica", "Espírito da Preguiça"),
        T("bradador", "Bradador"),
        T("pesadelo", "Pesadelo", 2),
        T("predador-mortal", "Predador mortal"),
        T("espectro-capitao", "Espectro capitão"),
        T("espectro-guardiao", "Espectro guardião"),
        T("espectro-arqueiro", "Espectro arqueiro"),
        T("livido", "Lívido"),
        T("carnical-atroz", "Carniçal atroz"),
        T("horda-de-carnicais", "Horda de carniçais", 2),
        T("morwen", "Morwen", cx=0.6, cy=0.3, z=0.82)],
    5: [T("tirano-mistico", "Tirano Místico", 2, "boss"),
        T("senhor-das-masmorras", "Senhor das Masmorras", 2, "boss"),
        T("olho-comandante", "Olho Comandante"),
        T("espectador", "Espectador"),
        T("notico", "Nótico"),
        T("otyugh", "Otyugh", 2),
        T("olho-solitario", "Olho Solitário"),
        T("armigero-do-vazio", "Armígero do Vazio"),
        T("brutamonte-do-vazio", "Brutamonte do Vazio", 2),
        T("espreitador-do-vazio", "Espreitador do Vazio"),
        T("maculado-do-vazio", "Maculado do Vazio"),
        T("oraculo-do-vazio", "Oráculo do Vazio"),
        T("lacaio-do-vazio", "Lacaio do Vazio"),
        T("halloran", "Halloran")],
}

def crop_art(path, cx, cy, z):
    im = Image.open(path).convert("RGB")
    s = int(min(im.size) * z)
    x = int(cx * im.width - s / 2); y = int(cy * im.height - s / 2)
    x = max(0, min(im.width - s, x)); y = max(0, min(im.height - s, y))
    return im.crop((x, y, x + s, y + s)).resize((W, W), Image.LANCZOS)

def make_token(art, kind, theme):
    tok = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    m = Image.new("L", (W, W), 0)
    ImageDraw.Draw(m).ellipse([PAD, PAD, W - PAD, W - PAD], fill=255)
    art = ImageEnhance.Contrast(art).enhance(1.06)
    # vinheta suave na borda para a arte assentar no aro
    vig = Image.new("L", (W, W), 0)
    ImageDraw.Draw(vig).ellipse([PAD + 40, PAD + 40, W - PAD - 40, W - PAD - 40], fill=255)
    vig = vig.filter(ImageFilter.GaussianBlur(60))
    dark = Image.new("RGB", (W, W), (6, 5, 8))
    art = Image.composite(art, dark, vig.point(lambda v: int(90 + v * 165 / 255)))
    tok.paste(art, (0, 0), m)
    rd = ImageDraw.Draw(tok)
    light, mid, darkc, edge = theme["boss"] if kind == "boss" else theme["ring"]
    width = 46 if kind == "boss" else 36
    for i in range(width):
        t = i / width
        col = tuple(int(darkc[k] + (light[k] - darkc[k]) * math.sin(math.pi * t)) for k in range(3))
        r = W / 2 - PAD + width / 2 - i
        rd.ellipse([W / 2 - r, W / 2 - r, W / 2 + r, W / 2 + r], outline=col + (255,), width=2)
    for r, wd in [(W / 2 - PAD + width / 2 + 2, 6), (W / 2 - PAD - width / 2 - 1, 5)]:
        rd.ellipse([W / 2 - r, W / 2 - r, W / 2 + r, W / 2 + r], outline=edge + (255,), width=wd)
    n = 12 if kind == "boss" else 8
    for i in range(n):
        ang = 2 * math.pi * i / n - math.pi / 2
        cx = W / 2 + (W / 2 - PAD) * math.cos(ang); cy = W / 2 + (W / 2 - PAD) * math.sin(ang)
        rd.ellipse([cx - 10, cy - 10, cx + 10, cy + 10], fill=light + (255,), outline=edge + (255,), width=3)
    if kind == "boss":
        theme["seal"](rd, light, darkc)
    return tok

if __name__ == "__main__":
    floor, src, out = int(sys.argv[1]), sys.argv[2], sys.argv[3]
    os.makedirs(out, exist_ok=True)
    manifest = []
    for t in TOKENS[floor]:
        path = glob.glob(os.path.join(src, t["slug"] + ".*"))[0]
        tok = make_token(crop_art(path, t["cx"], t["cy"], t["z"]), t["kind"], THEMES[floor])
        px = 256 * t["size"]
        name = f'{t["slug"]}-{t["size"]}x{t["size"]}.png'
        tok.resize((px, px), Image.LANCZOS).save(os.path.join(out, name), optimize=True)
        manifest.append({"arquivo": name, "nome": t["nome"], "tamanho_foundry": t["size"], "pixels": px})
    json.dump(manifest, open(os.path.join(out, "tokens.json"), "w", encoding="utf8"), ensure_ascii=False, indent=2)
    print(len(manifest), "tokens em", out)
