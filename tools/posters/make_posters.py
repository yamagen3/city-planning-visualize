#!/usr/bin/env python3
"""
生まれ選択シミュレーションの背景ポスターを作る（シルクスクリーン／リソグラフ風）。
画像生成モデルや写真は使わず、numpy と Pillow だけで「版」を重ねて刷る。

  版（Plate）= 1色のインクが乗る場所（0..1 のマスク）
  1. 紙：生成り色＋繊維のむら
  2. 空：グラデーションを網点（ハーフトーン）に変換
  3. 太陽・月：ベタ＋夕日の縞
  4. 遠景（山・丘）→ 中景（街並み）→ 近景（話ごとのモチーフ）を濃いインクで
  5. 版ずれ（各版を数px ずらす）、インクのかすれ・むら、輪郭のざらつき
  6. インクは乗算で重ねる（重なった部分が混色になる＝刷り重ねの色）

使い方: python3 tools/posters/make_posters.py [出力ディレクトリ(既定 img/sim)] [id ...]
シナリオの一覧（タイトル・場所・年）は js/scenarios.js から node で読み出す。
"""
import json
import math
import os
import random
import subprocess
import sys
import zlib

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
# 日本語フォント：環境変数 POSTER_FONT を優先し、なければ OS ごとのよくある場所を探す
FONT_CANDIDATES = [
    '/usr/share/fonts/opentype/ipafont-gothic/ipag.ttf',
    '/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc',
    '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
    '/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc',
    '/System/Library/Fonts/ヒラギノ角ゴシック W6.ttc',
    '/System/Library/Fonts/Hiragino Sans GB.ttc',
    'C:/Windows/Fonts/YuGothB.ttc',
    'C:/Windows/Fonts/meiryo.ttc',
    'C:/Windows/Fonts/msgothic.ttc',
]


def find_font():
    env = os.environ.get('POSTER_FONT')
    for f in ([env] if env else []) + FONT_CANDIDATES:
        if f and os.path.exists(f):
            return f
    sys.exit('日本語フォントが見つかりません。環境変数 POSTER_FONT にフォントファイル（.ttf/.ttc/.otf）のパスを指定してください。')


FONT = None  # main() で find_font() の結果を入れる

# リソグラフのインク色に近い色
INK = {
    'yellow': '#ffe14d', 'sunflower': '#ffb511', 'orange': '#ff6c2f', 'red': '#f15060', 'pink': '#ff7fb0',
    'marine': '#d2515e', 'burgundy': '#914e72', 'purple': '#765ba7', 'blue': '#0078bf', 'aqua': '#5ec8e5',
    'mint': '#82d8d5', 'teal': '#00838a', 'lagoon': '#2f6165', 'green': '#00a95c', 'federal': '#3d5588',
    'navy': '#1f2a44', 'black': '#24211f', 'brown': '#925f52', 'lightgray': '#88898a',
}


def rgb(h):
    h = INK.get(h, h)
    return np.array([int(h[i:i + 2], 16) for i in (1, 3, 5)], dtype=np.float32) / 255.0


# ---------------------------------------------------------------- 版

class Plate:
    """1色ぶんの版。2倍で描いて縮小し、輪郭をなめらかにする。"""
    SS = 2

    def __init__(self, W, H):
        self.W, self.H = W, H
        self.img = Image.new('L', (W * self.SS, H * self.SS), 0)
        self.d = ImageDraw.Draw(self.img)

    def _p(self, pts):
        return [(x * self.SS, y * self.SS) for x, y in pts]

    def poly(self, pts, v=255):
        self.d.polygon(self._p(pts), fill=v)

    def rect(self, x0, y0, x1, y1, v=255):
        self.d.rectangle([min(x0, x1) * self.SS, min(y0, y1) * self.SS, max(x0, x1) * self.SS, max(y0, y1) * self.SS], fill=v)

    def ellipse(self, cx, cy, rx, ry, v=255):
        self.d.ellipse([(cx - rx) * self.SS, (cy - ry) * self.SS, (cx + rx) * self.SS, (cy + ry) * self.SS], fill=v)

    def line(self, pts, w, v=255):
        self.d.line(self._p(pts), fill=v, width=max(1, int(round(w * self.SS))), joint='curve')

    def text(self, xy, s, font, v=255, anchor='la', stroke=0):
        # 2倍の版に描くので、文字も2倍の大きさで（縮小すると指定どおりの大きさになる）
        font = font.font_variant(size=int(font.size * self.SS))
        self.d.text((xy[0] * self.SS, xy[1] * self.SS), s, font=font, fill=v, anchor=anchor,
                    stroke_width=int(stroke * self.SS), stroke_fill=v)

    def mask(self):
        return np.asarray(self.img.resize((self.W, self.H), Image.LANCZOS), dtype=np.float32) / 255.0


def noise(W, H, scale, rng):
    """低周波ノイズ（0..1）。scale=粒の大きさ(px)"""
    w, h = max(2, int(W / scale) + 2), max(2, int(H / scale) + 2)
    small = Image.fromarray((rng.random((h, w)) * 255).astype(np.uint8))
    return np.asarray(small.resize((W, H), Image.BICUBIC), dtype=np.float32) / 255.0


def halftone(val, cell, angle):
    """濃さ val(0..1) を網点に。cell=網点の間隔(px)、angle=スクリーン角度"""
    H, W = val.shape
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    a = math.radians(angle)
    u = xx * math.cos(a) + yy * math.sin(a)
    v = -xx * math.sin(a) + yy * math.cos(a)
    fu = (u / cell) % 1.0 - 0.5
    fv = (v / cell) % 1.0 - 0.5
    d = np.sqrt(fu * fu + fv * fv) * cell
    r = np.sqrt(np.clip(val, 0, 1)) * cell * 0.74
    return np.clip(r - d + 0.5, 0, 1)


def shift(a, dx, dy):
    """版ずれ。端は折り返さずに端の値をのばす"""
    H, W = a.shape
    p = np.pad(a, ((abs(dy), abs(dy)), (abs(dx), abs(dx))), mode='edge')
    return p[abs(dy) - dy:abs(dy) - dy + H, abs(dx) - dx:abs(dx) - dx + W]


# ---------------------------------------------------------------- モチーフ

class Scene:
    def __init__(self, W, H, seed, horizon):
        self.W, self.H = W, H
        self.r = random.Random(seed)
        self.hy = H * horizon
        self.u = min(W, H) / 1000.0  # 1単位 = 短辺の1/1000

    # 遠景
    def mountains(self, p, y, amp, n, jag=0.35, snow=None, x0=0, x1=None):
        r, W = self.r, self.W
        x1 = W if x1 is None else x1
        pts = [(x0, self.H)]
        peaks = []
        for i in range(n + 1):
            x = x0 + (x1 - x0) * i / n
            hh = amp * (0.45 + 0.55 * r.random())
            pts.append((x - (x1 - x0) / n * 0.5 * jag, y - hh * 0.55))
            pts.append((x, y - hh))
            peaks.append((x, y - hh, hh))
        pts.append((x1, self.H))
        p.poly(pts)
        if snow is not None:
            for x, py, hh in peaks:
                s = hh * 0.22
                p.poly([(x - s * 0.9, py + s), (x, py), (x + s * 0.9, py + s), (x + s * .3, py + s * .75), (x - s * .25, py + s * 1.05)], 0)

    def hills(self, p, y, amp, waves=3, phase=0):
        W = self.W
        pts = [(0, self.H)]
        for i in range(0, 101):
            x = W * i / 100
            t = i / 100 * math.pi * waves + phase
            pts.append((x, y - amp * (0.6 + 0.4 * math.sin(t) * math.cos(t * 0.37 + 1.3))))
        pts.append((W, self.H))
        p.poly(pts)

    def ground(self, p, y=None):
        p.rect(0, self.hy if y is None else y, self.W, self.H)

    # 建物
    def bldg(self, p, x, w, h, base=None, win=True, roof=None, cols=None):
        base = self.hy if base is None else base
        u = self.u
        p.rect(x, base - h, x + w, base)
        if roof == 'step':
            p.rect(x + w * .2, base - h - 14 * u, x + w * .8, base - h)
        elif roof == 'antenna':
            p.line([(x + w * .5, base - h), (x + w * .5, base - h - 40 * u)], 2.5 * u)
        if win and w > 18 * u and h > 24 * u:
            cols = cols or max(2, int(w / (13 * u)))
            rows = int((h - 12 * u) / (16 * u))
            cw = w / cols
            for i in range(cols):
                for j in range(rows):
                    if self.r.random() < 0.82:
                        wx, wy = x + i * cw + cw * .28, base - h + 10 * u + j * 16 * u
                        p.rect(wx, wy, wx + cw * .44, wy + 8 * u, 0)

    def tower(self, p, x, w, h, base=None):
        base = self.hy if base is None else base
        u = self.u
        p.rect(x, base - h, x + w, base)
        p.rect(x + w * .15, base - h - 10 * u, x + w * .85, base - h)
        for i in range(1, 4):  # 縦のスリット窓
            sx = x + w * i / 4
            p.rect(sx - 1.6 * u, base - h + 16 * u, sx + 1.6 * u, base - 18 * u, 0)
        for j in range(int(h / (34 * u))):  # 数フロアおきの帯
            yy = base - h + 22 * u + j * 34 * u
            p.rect(x + 3 * u, yy, x + w - 3 * u, yy + 2.2 * u, 0)

    def slab(self, p, x, w, h, base=None):  # 団地・板状マンション
        base = self.hy if base is None else base
        u = self.u
        p.rect(x, base - h, x + w, base)
        fl = max(2, int(h / (15 * u)))
        for j in range(fl):
            yy = base - h + (j + .62) * h / fl
            p.rect(x + 4 * u, yy, x + w - 4 * u, yy + 2.4 * u, 0)
        for i in range(1, int(w / (60 * u)) + 1):  # 階段室
            sx = x + i * w / (int(w / (60 * u)) + 1)
            p.rect(sx - 4 * u, base - h, sx + 4 * u, base, 0)
            p.rect(sx - 2 * u, base - h, sx + 2 * u, base)

    def house(self, p, x, w, h, base=None, pitch=.55):
        base = self.hy if base is None else base
        p.rect(x + w * .08, base - h, x + w * .92, base)
        p.poly([(x - w * .04, base - h), (x + w * .5, base - h - w * pitch * .6), (x + w * 1.04, base - h)])
        u = self.u
        if w > 30 * u:
            p.rect(x + w * .3, base - h * .62, x + w * .46, base - h * .3, 0)

    def machiya(self, p, x, w, h, base=None):
        base = self.hy if base is None else base
        u = self.u
        p.rect(x, base - h, x + w, base)
        p.poly([(x - 6 * u, base - h * .55), (x + w + 6 * u, base - h * .55), (x + w, base - h * .7), (x, base - h * .7)])
        p.poly([(x - 4 * u, base - h), (x + w + 4 * u, base - h), (x + w - 6 * u, base - h - 16 * u), (x + 6 * u, base - h - 16 * u)])
        n = int(w / (6 * u))
        for i in range(1, n):  # 格子
            lx = x + i * w / n
            p.rect(lx - .8 * u, base - h * .48, lx + .8 * u, base - 4 * u, 0)

    def sawtooth(self, p, x, w, h, base=None, n=4):
        base = self.hy if base is None else base
        p.rect(x, base - h, x + w, base)
        tw = w / n
        u = self.u
        for i in range(n):
            a = x + i * tw
            p.poly([(a, base - h), (a + tw, base - h - tw * .55), (a + tw, base - h)])
            p.rect(a + tw * .78, base - h - tw * .5, a + tw * .95, base - h - 3 * u, 0)

    def chimney(self, p, x, w, h, base=None, smoke=None):
        base = self.hy if base is None else base
        p.poly([(x - w * .15, base), (x + w * 1.15, base), (x + w, base - h), (x, base - h)])
        u = self.u
        for k in range(3):
            yy = base - h + 10 * u + k * 9 * u
            p.rect(x - 1, yy, x + w + 1, yy + 3 * u, 0)
        if smoke is not None:
            cx, cy = x + w / 2, base - h - 14 * u
            for k in range(6):
                rr = (12 + k * 7) * u
                smoke.ellipse(cx + k * 22 * u + self.r.uniform(-4, 4) * u, cy - k * 12 * u, rr, rr * .8)

    def tree(self, p, x, r, base=None):
        base = self.hy if base is None else base
        u = self.u
        p.rect(x - r * .09, base - r * 1.2, x + r * .09, base)
        p.ellipse(x, base - r * 1.55, r, r * .95)
        p.ellipse(x - r * .55, base - r * 1.25, r * .62, r * .55)
        p.ellipse(x + r * .55, base - r * 1.3, r * .62, r * .55)

    def conifer(self, p, x, w, h, base=None):
        base = self.hy if base is None else base
        for k in range(3):
            t = k / 3
            p.poly([(x - w * (1 - t * .25) / 2, base - h * (.18 + t * .3)), (x, base - h * (.55 + t * .45)), (x + w * (1 - t * .25) / 2, base - h * (.18 + t * .3))])
        p.rect(x - w * .06, base - h * .2, x + w * .06, base)

    def palm(self, p, x, h, base=None):
        base = self.hy if base is None else base
        u = self.u
        top = (x + h * .12, base - h)
        p.line([(x, base), (x + h * .05, base - h * .5), top], 5 * u)
        for k in range(7):
            a = math.pi * (1.05 + k * .15)
            L = h * .42
            p.line([top, (top[0] + math.cos(a) * L * .55, top[1] + math.sin(a) * L * .35 - 4 * u), (top[0] + math.cos(a) * L, top[1] + math.sin(a) * L * .12 + L * .32)], 4 * u)

    def pagoda(self, p, x, w, h, base=None, tiers=5):
        base = self.hy if base is None else base
        u = self.u
        th = h * .8 / tiers
        for k in range(tiers):
            ww = w * (1 - k * .11)
            yb = base - k * th
            p.rect(x - ww * .32, yb - th, x + ww * .32, yb)
            p.poly([(x - ww * .62, yb - th * .78), (x + ww * .62, yb - th * .78), (x + ww * .4, yb - th * 1.02), (x - ww * .4, yb - th * 1.02)])
            p.poly([(x - ww * .62, yb - th * .78), (x - ww * .72, yb - th * .9), (x - ww * .5, yb - th * .86)])
            p.poly([(x + ww * .62, yb - th * .78), (x + ww * .72, yb - th * .9), (x + ww * .5, yb - th * .86)])
        p.line([(x, base - tiers * th), (x, base - h)], 3 * u)
        for k in range(5):
            p.ellipse(x, base - tiers * th - 6 * u - k * 7 * u, 4 * u, 1.6 * u)

    def headframe(self, p, x, w, h, base=None):  # 炭鉱の立坑やぐら
        base = self.hy if base is None else base
        u = self.u
        lw = 4 * u
        L, R, T = (x, base), (x + w, base), (x + w * .5, base - h)
        p.line([L, (x + w * .35, base - h)], lw)
        p.line([R, (x + w * .65, base - h)], lw)
        for k in range(1, 5):
            t = k / 5
            yy = base - h * t
            xl, xr = x + w * .35 * t, x + w - w * .35 * t
            p.line([(xl, yy), (xr, yy)], lw * .7)
            if k < 5:
                p.line([(xl, yy), (x + w - w * .35 * (t + .2), base - h * (t + .2))], lw * .5)
        p.rect(x + w * .3, base - h - 8 * u, x + w * .7, base - h + 4 * u)
        for sx in (x + w * .38, x + w * .62):
            p.ellipse(sx, base - h - 14 * u, 13 * u, 13 * u)
            p.ellipse(sx, base - h - 14 * u, 9 * u, 9 * u, 0)
        p.line([(x - w * .6, base), (x + w * .38, base - h - 14 * u)], 2 * u)  # 斜めの支柱
        _ = T

    def crane(self, p, x, h, base=None, flip=False):
        base = self.hy if base is None else base
        u = self.u
        s = -1 if flip else 1
        p.line([(x, base), (x, base - h)], 5 * u)
        p.line([(x + 30 * u * s, base), (x + 30 * u * s, base - h)], 5 * u)
        for k in range(6):
            yy = base - h * k / 6
            p.line([(x, yy), (x + 30 * u * s, yy - h / 6)], 2 * u)
        p.rect(x - 70 * u * s, base - h - 10 * u, x + 150 * u * s, base - h)
        p.line([(x + 15 * u * s, base - h - 50 * u), (x - 70 * u * s, base - h - 10 * u)], 2 * u)
        p.line([(x + 15 * u * s, base - h - 50 * u), (x + 150 * u * s, base - h - 10 * u)], 2 * u)
        p.line([(x + 120 * u * s, base - h), (x + 120 * u * s, base - h * .55)], 1.5 * u)

    def gastank(self, p, x, r, base=None):
        base = self.hy if base is None else base
        u = self.u
        for k in (-.7, -.25, .25, .7):
            p.line([(x + r * k, base), (x + r * k, base - r)], 3 * u)
        p.ellipse(x, base - r * 1.25, r, r)
        p.line([(x - r, base - r * 1.25), (x + r, base - r * 1.25)], 1.5 * u, 0)

    def ballpark(self, p, x, w, h, base=None):
        base = self.hy if base is None else base
        u = self.u
        p.poly([(x, base), (x, base - h * .55), (x + w * .5, base - h), (x + w, base - h * .55), (x + w, base)])
        for k in range(1, 12):  # ガラス壁の縦桟
            lx = x + w * .08 + k * w * .07
            p.rect(lx - 1.2 * u, base - h * .5 + abs(lx - x - w * .5) * 0, lx + 1.2 * u, base - 6 * u, 0)
        p.line([(x - 10 * u, base - h * .55), (x + w * .5, base - h - 4 * u), (x + w + 10 * u, base - h * .55)], 3 * u, 0)

    def airplane(self, p, cx, cy, s, ang=-8):
        a = math.radians(ang)
        def T(x, y):
            return (cx + (x * math.cos(a) - y * math.sin(a)) * s, cy + (x * math.sin(a) + y * math.cos(a)) * s)
        p.poly([T(-60, -4), T(52, -5), T(64, 0), T(52, 5), T(-60, 4)])
        p.poly([T(-4, 0), T(16, 0), T(-14, 46), T(-24, 46)])
        p.poly([T(-4, 0), T(16, 0), T(-14, -40), T(-22, -40)])
        p.poly([T(-52, 0), T(-42, 0), T(-60, 18), T(-66, 18)])
        p.poly([T(-50, -2), T(-42, -2), T(-62, -22), T(-68, -22)])

    def tram(self, p, x, w, base=None, wire=None):
        base = self.hy if base is None else base
        u = self.u
        h = w * .32
        p.rect(x, base - h, x + w, base - 6 * u)
        p.poly([(x, base - h), (x + w * .06, base - h - 6 * u), (x + w * .94, base - h - 6 * u), (x + w, base - h)])
        for i in range(6):
            wx = x + w * (.06 + i * .15)
            p.rect(wx, base - h * .82, wx + w * .11, base - h * .5, 0)
        for wx in (x + w * .2, x + w * .8):
            p.ellipse(wx, base - 6 * u, 6 * u, 6 * u)
        px = x + w * .5
        p.line([(px - 14 * u, base - h - 6 * u), (px + 8 * u, base - h - 30 * u), (px - 8 * u, base - h - 30 * u)], 2 * u)
        if wire is not None:
            wire.line([(0, base - h - 30 * u), (self.W, base - h - 31 * u)], 1.6 * u)

    def train(self, p, x, w, base=None):
        base = self.hy if base is None else base
        u = self.u
        h = 34 * u
        cars = max(1, int(w / (150 * u)))
        cw = w / cars
        for c in range(cars):
            a = x + c * cw
            p.rect(a + 2 * u, base - h, a + cw - 2 * u, base - 4 * u)
            for i in range(int(cw / (22 * u))):
                wx = a + 10 * u + i * 22 * u
                p.rect(wx, base - h + 7 * u, wx + 13 * u, base - h + 17 * u, 0)
        p.rect(x, base - h * .3, x + w, base - h * .3 + 3 * u, 0)

    def crossing(self, p, stripe, x, base=None):
        base = self.hy if base is None else base
        u = self.u
        p.rect(x - 3 * u, base - 110 * u, x + 3 * u, base)
        p.poly([(x - 20 * u, base - 110 * u), (x + 20 * u, base - 92 * u), (x + 20 * u, base - 86 * u), (x - 20 * u, base - 104 * u)])
        p.poly([(x + 20 * u, base - 110 * u), (x - 20 * u, base - 92 * u), (x - 20 * u, base - 86 * u), (x + 20 * u, base - 104 * u)])
        p.ellipse(x - 14 * u, base - 72 * u, 8 * u, 8 * u)
        p.ellipse(x + 14 * u, base - 72 * u, 8 * u, 8 * u)
        L = 220 * u
        for k in range(8):  # 遮断機の縞
            a = x + 8 * u + k * L / 8
            (stripe if k % 2 == 0 else p).poly([(a, base - 52 * u), (a + L / 8, base - 52 * u - L / 8 * .1), (a + L / 8, base - 46 * u - L / 8 * .1), (a, base - 46 * u)])

    def fence(self, p, x0, x1, h, base=None):
        base = self.hy if base is None else base
        u = self.u
        n = int((x1 - x0) / (60 * u))
        for i in range(n + 1):
            x = x0 + i * (x1 - x0) / max(1, n)
            p.line([(x, base), (x, base - h), (x + 8 * u, base - h - 10 * u)], 3 * u)
        step = 10 * u
        k = x0 - h
        while k < x1:
            p.line([(max(x0, k), base - max(0, x0 - k)), (min(x1, k + h), base - h + max(0, k + h - x1))], 1.7 * u)
            p.line([(max(x0, k), base - h + max(0, x0 - k)), (min(x1, k + h), base - max(0, k + h - x1))], 1.7 * u)
            k += step * 1.6
        p.line([(x0, base - h), (x1, base - h)], 2 * u)
        for j in range(3):  # 有刺鉄線
            p.line([(x0 + 8 * u, base - h - 4 * u - j * 4 * u), (x1 + 8 * u, base - h - 4 * u - j * 4 * u)], 1.4 * u)

    def truck(self, p, x, w, base=None):
        base = self.hy if base is None else base
        u = self.u
        h = w * .34
        p.rect(x, base - h, x + w * .74, base - 8 * u)
        p.poly([(x + w * .76, base - 8 * u), (x + w * .76, base - h * .78), (x + w * .92, base - h * .78), (x + w, base - h * .4), (x + w, base - 8 * u)])
        p.rect(x + w * .8, base - h * .7, x + w * .9, base - h * .45, 0)
        for wx in (x + w * .15, x + w * .3, x + w * .86):
            p.ellipse(wx, base - 7 * u, 7 * u, 7 * u)

    def highway(self, p, y, th, pillars=8):
        u = self.u
        p.rect(0, y, self.W, y + th)
        p.rect(0, y - 8 * u, self.W, y - 5 * u)
        for i in range(pillars):
            x = (i + .5) * self.W / pillars
            p.rect(x - 9 * u, y + th, x + 9 * u, self.hy)

    def warehouse(self, p, x, w, h, base=None):
        base = self.hy if base is None else base
        u = self.u
        p.rect(x, base - h, x + w, base)
        for i in range(int(w / (40 * u))):  # 搬入口
            dx = x + 14 * u + i * 40 * u
            p.rect(dx, base - 26 * u, dx + 24 * u, base, 0)
        for j in range(1, 5):  # 階の帯（ランプ）
            yy = base - h * j / 5
            p.rect(x, yy, x + w, yy + 3 * u, 0)
        p.poly([(x + w, base), (x + w + h * .6, base), (x + w, base - h * .6)])  # 車路のスロープ

    def arcade(self, p, x, w, h, base=None):  # 商店街のアーケード
        base = self.hy if base is None else base
        u = self.u
        for i in range(int(w / (36 * u)) + 1):
            px = x + i * 36 * u
            p.rect(px - 2 * u, base - h, px + 2 * u, base)
        pts = [(x - 10 * u, base - h)]
        for k in range(21):
            t = k / 20
            pts.append((x - 10 * u + (w + 20 * u) * t, base - h - math.sin(t * math.pi) * h * .25))
        pts.append((x + w + 10 * u, base - h))
        p.poly(pts)

    def furrows(self, p, y0, rows=14, vx=None, gap=.42):
        """畑のうね（透視図）。消失点 vx に向かって収束する帯"""
        W, H = self.W, self.H
        vx = W * .5 if vx is None else vx
        n = rows * 2
        for i in range(n):
            if i % 2:
                continue
            a0, a1 = -0.8 + 2.6 * i / n, -0.8 + 2.6 * (i + 1 - gap) / n
            p.poly([(vx + (a0 * W - vx) * 0.04, y0), (vx + (a1 * W - vx) * 0.04, y0), (a1 * W, H), (a0 * W, H)])

    def waves(self, p, y0, y1, v=0):
        u = self.u
        y = y0 + 8 * u
        k = 0
        while y < y1:
            amp = 2 * u + (y - y0) / (y1 - y0 + 1) * 5 * u
            seg = 30 * u + (y - y0) * .4
            x = -self.r.random() * seg
            while x < self.W:
                p.line([(x, y), (x + seg * .25, y - amp), (x + seg * .5, y)], 1.6 * u + (y - y0) / (y1 - y0 + 1) * 2 * u, v)
                x += seg * 1.4
            y += 7 * u + (y - y0) * .09
            k += 1

    def floor(self, p, vx=None, rays=14, rows=9):
        """地面に奥行きの線（横線は奥ほど詰まり、縦線は消失点へ）。紙の色で抜く"""
        W, H, u = self.W, self.H, self.u
        vx = W * .5 if vx is None else vx
        y0 = self.hy + 6 * u
        for k in range(rows):
            t = ((k + 1) / rows) ** 1.9
            y = y0 + (H - y0) * t
            p.rect(0, y, W, y + (1 + 2.2 * t) * u, 0)
        for k in range(rays + 1):
            x = -W * .6 + W * 2.2 * k / rays
            p.line([(vx + (x - vx) * .02, y0), (x, H)], 1.6 * u, 0)

    def avenue(self, p, vx, vy, n=9):
        """並木道（両側の街路樹が奥へ小さくなる）"""
        W, H = self.W, self.H
        for k in range(n):
            t = (k + 1) / n
            t = t ** 1.8
            for side in (-1, 1):
                x = vx + side * (W * .62) * t
                base = vy + (H - vy) * t * .92
                self.tree(p, x, 10 * self.u + 120 * self.u * t, base)

    def wires(self, p, y, sag=18):
        u = self.u
        for k in range(3):
            pts = [(self.W * i / 40, y + k * 9 * u + sag * u * math.sin(math.pi * ((i % 20) / 20))) for i in range(41)]
            p.line(pts, 1.2 * u)


# ---------------------------------------------------------------- 1枚を刷る

def skyline(sc, p, rng, base, hmin, hmax, wmin, wmax, kinds=('b',), gap=(0, 8), x0=None, x1=None):
    u = sc.u
    x = (-rng.uniform(0, 40) * u) if x0 is None else x0
    x1 = sc.W if x1 is None else x1
    while x < x1:
        w = rng.uniform(wmin, wmax) * u
        h = rng.uniform(hmin, hmax) * u
        k = rng.choice(kinds)
        if k == 'b':
            sc.bldg(p, x, w, h, base, roof=rng.choice([None, None, 'step', 'antenna']))
        elif k == 'h':
            sc.house(p, x, w, h * .45, base)
        elif k == 's':
            sc.slab(p, x, w * 1.6, h * .7, base)
            w *= 1.6
        elif k == 't':
            sc.tower(p, x, w * .7, h * 1.8, base)
            w *= .7
        elif k == 'm':
            sc.machiya(p, x, w, h, base)
        elif k == 'f':
            sc.sawtooth(p, x, w * 1.4, h * .4, base, n=rng.randint(3, 5))
            w *= 1.4
        x += w + rng.uniform(*gap) * u


def render(spec, W, H, text=None, seed=0):
    rng = random.Random(seed)
    nrng = np.random.default_rng(seed)
    horizon = spec.get('horizon', .7)
    sc = Scene(W, H, seed, horizon)
    sc.r = rng
    u = sc.u
    inks = spec['inks']  # [空, 太陽, 中景, 近景]
    plates = {k: Plate(W, H) for k in ('sun', 'far', 'mid', 'near', 'smoke', 'accent')}

    # 太陽（夕日の縞は近景インクで刷らずに紙を残す）
    sx, sy = W * spec.get('sun', (.68, .36))[0], H * spec.get('sun', (.68, .36))[1]
    sr = min(W, H) * spec.get('sunr', .17)
    plates['sun'].ellipse(sx, sy, sr, sr)
    if spec.get('stripes', True):
        for k in range(6):
            yy = sy + sr * (.12 + k * .16)
            plates['sun'].rect(sx - sr, yy, sx + sr, yy + sr * (.02 + k * .018), 0)

    fn = SCENES[spec['scene']]
    fn(sc, plates, rng)

    # 雲：空の網点を細長く抜いて紙の色を出す
    cloud = Plate(W, H)
    for k in range(spec.get('clouds', 3)):
        cy = sc.hy * rng.uniform(.12, .62)
        cx = W * rng.uniform(.05, .95)
        L = W * rng.uniform(.12, .26)
        th = 9 * u * rng.uniform(.8, 1.4)
        for j in range(3):
            off = (j - 1) * th * 1.5
            l2 = L * (1 - abs(j - 1) * .35)
            cloud.ellipse(cx + (j - 1) * L * .12, cy + off, l2 / 2, th / 2)

    # 空のグラデーション → 網点
    yy = np.linspace(0, 1, H, dtype=np.float32)[:, None] * np.ones((1, W), np.float32)
    hz = sc.hy / H
    sky = np.clip(1 - yy / hz, 0, 1) ** spec.get('skypow', 1.25) * spec.get('skymax', .85) + 0.08
    sky = np.where(yy < hz, sky, 0.0)
    sky_a = halftone(sky, 7.5 * u * 1.6, 22)

    # 文字（ポスター版のみ）。題名は近景インク、年は太陽インク、下の場所は地面を抜いて紙の色で
    if text:
        tp = Plate(W, H)
        t2 = Plate(W, H)
        f_mid = ImageFont.truetype(FONT, int(W * .042))
        f_sm = ImageFont.truetype(FONT, int(W * .03))
        f_big, lines = fit_title(text['title'], W * .1, W * .84)
        y = H * .06
        for ln in lines:
            tp.text((W * .08, y), ln, f_big, stroke=W * .0022)
            y += f_big.size * 1.18
        t2.rect(W * .08, y + W * .01, W * .2, y + W * .022)
        t2.text((W * .08, y + W * .05), text['years'], f_mid, stroke=W * .0012)
        plates['near'].text((W * .08, H * .955), text['place'], f_sm, v=0, anchor='ls', stroke=W * .0006)
        plates['near'].text((W * .92, H * .955), text['romaji'], f_sm, v=0, anchor='rs', stroke=W * .0006)
        sky_a *= (1 - tp.mask()) * (1 - t2.mask())

    # 版ごとの網点・ベタ
    layers = []  # (インク色, アルファ)
    far = plates['far'].mask()
    solid = np.maximum(plates['mid'].mask(), plates['near'].mask())
    # 空と太陽は、手前の版の下を抜いておく（刷り重ねで濁らないように）
    sunm = plates['sun'].mask()
    layers.append((rgb(inks[0]), sky_a * .9 * (1 - np.maximum(solid, far * .7)) * (1 - sunm) * (1 - cloud.mask())))
    layers.append((rgb(inks[1]), plates['sun'].mask() * (1 - solid) * (1 - far * .55)))
    layers.append((rgb(inks[2]), far * halftone(np.full((H, W), spec.get('fartint', .42), np.float32), 6 * u * 1.6, 67)))
    layers.append((rgb(inks[2]), plates['mid'].mask()))
    sm = plates['smoke'].mask()
    if sm.max() > 0:
        layers.append((rgb(inks[0]), sm * halftone(np.full((H, W), .6, np.float32), 5 * u * 1.6, 45)))
    acc = plates['accent'].mask()
    if acc.max() > 0:
        layers.append((rgb(inks[1]), acc))
    layers.append((rgb(inks[3]), plates['near'].mask()))
    if text:
        layers.append((rgb(inks[3]), tp.mask()))
        layers.append((rgb(inks[1]), t2.mask()))

    return print_inks(layers, W, H, rng, nrng, spec.get('paper', '#f4ecdc'), u)


def print_inks(layers, W, H, rng, nrng, paper_hex, u, knock=None, misreg=3, grain=True, woodgrain=False, rough=True):
    """版を紙に刷る：版ずれ・むら・かすれ・ざらつき → 乗算で重ねる。knock=全版から抜く（紙の色を出す）マスク"""
    paper = rgb(paper_hex)[None, None, :] * np.ones((H, W, 3), np.float32)
    fib = noise(W, H, 3 * u * 1.6, nrng) * .5 + noise(W, H, 40 * u * 1.6, nrng) * .5
    paper *= (0.94 + 0.06 * fib)[:, :, None]
    out = paper.copy()
    blot = noise(W, H, 90 * u * 1.6, nrng)
    grit = nrng.random((H, W)).astype(np.float32)
    if woodgrain:  # 木目：横に長く伸びたむら
        small = Image.fromarray((nrng.random((max(2, H // 6), 6)) * 255).astype(np.uint8))
        wood = np.asarray(small.resize((W, H), Image.BICUBIC), dtype=np.float32) / 255.0
    for i, (col, a) in enumerate(layers):
        dx, dy = rng.randint(-misreg, misreg), rng.randint(-misreg, misreg)
        a = shift(a, dx, dy)
        if rough:
            edge = np.clip(a * (1 - a) * 4, 0, 1)
            a = np.clip(a + (noise(W, H, 1.5, nrng) - .5) * .9 * edge, 0, 1)
        dens = 0.9 + 0.1 * np.roll(blot, (i * 11, i * 37), axis=(0, 1))
        if woodgrain:
            dens = dens * (0.86 + 0.14 * np.roll(wood, i * 29, axis=0))
        drop = (np.roll(grit, (i * 7, i * 13), axis=(0, 1)) > .992).astype(np.float32) * .75
        a = a * dens * (1 - drop)
        if knock is not None:
            a = a * (1 - knock)
        out *= 1 - a[:, :, None] * (1 - col[None, None, :])
    if grain:
        out *= (0.965 + 0.07 * nrng.random((H, W)).astype(np.float32))[:, :, None]
    return Image.fromarray((np.clip(out, 0, 1) * 255).astype(np.uint8), 'RGB')


def split_title(t, font, maxw):
    """題名を1〜2行に。助詞・読点の直後で切れる位置を優先し、入らなければ None"""
    if font.getlength(t) <= maxw:
        return 0, [t]
    cands = []
    for i in range(2, len(t) - 1):
        a, b = t[:i], t[i:]
        if font.getlength(a) > maxw or font.getlength(b) > maxw:
            continue
        good = a[-1] in '、のがにでをとはへ' and b[0] not in 'ーぁぃぅぇぉっゃゅょァィゥェォッャュョ'
        cands.append((0 if a.endswith('、') else 1 if good else 9, abs(len(a) - len(b)), [a, b]))
    if not cands:
        return 99, None
    best = min(cands)
    return best[0], best[2]


def fit_title(t, size, maxw):
    while size > 20:
        f = ImageFont.truetype(FONT, int(size))
        q, lines = split_title(t, f, maxw)
        if q < 9 or (lines and size < 34):
            return f, lines
        size *= .92
    return ImageFont.truetype(FONT, int(size)), [t]


# ---------------------------------------------------------------- 話ごとの情景

def s_kunitachi(sc, P, r):
    u, W = sc.u, sc.W
    sc.hills(P['far'], sc.hy - 30 * u, 50 * u, 2)
    skyline(sc, P['mid'], r, sc.hy, 30, 70, 30, 60, ('h', 'b'))
    sc.slab(P['mid'], W * .58, 170 * u, 230 * u)  # 並木より高いマンション
    sc.ground(P['far'], sc.hy + 4 * u)  # 地面は網点の淡い色、並木は濃いインクで
    vx = W * .5
    for side in (-1, 1):  # 歩道（紙の色）
        P['far'].poly([(vx + side * 4 * u, sc.hy + 4 * u), (vx + side * 10 * u, sc.hy + 4 * u), (vx + side * W * .5, sc.H), (vx + side * W * .3, sc.H)], 0)
    sc.avenue(P['near'], vx, sc.hy)
    for k in range(10):  # 中央線
        t = (k + .5) / 10
        y = sc.hy + 8 * u + (sc.H - sc.hy) * t * t
        P['accent'].rect(vx - (1 + 6 * t * t) * u, y, vx + (1 + 6 * t * t) * u, y + (4 + 30 * t) * u)


def s_nerima(sc, P, r):
    u, W = sc.u, sc.W
    skyline(sc, P['far'], r, sc.hy, 40, 110, 30, 70, ('b', 's'))
    skyline(sc, P['mid'], r, sc.hy, 50, 90, 50, 80, ('h',), gap=(10, 50), x0=W * .45)
    for x in (W * .08, W * .2, W * .33):
        sc.tree(P['mid'], x, 28 * u)
    sc.ground(P['near'], sc.hy + 6 * u)
    sc.furrows(P['accent'], sc.hy + 6 * u, rows=12, vx=W * .3)
    sc.wires(P['near'], sc.hy - 150 * u)
    for x in (W * .12, W * .7):
        P['near'].rect(x - 3 * u, sc.hy - 170 * u, x + 3 * u, sc.hy + 6 * u)


def s_tama(sc, P, r):
    u, W = sc.u, sc.W
    sc.hills(P['far'], sc.hy - 60 * u, 90 * u, 2.4, 1)
    for k in range(4):
        x = W * (.05 + k * .24) + r.uniform(-20, 20) * u
        sc.slab(P['mid'], x, 190 * u, r.uniform(80, 120) * u, sc.hy - 10 * u - k % 2 * 25 * u)
    sc.hills(P['near'], sc.hy + 30 * u, 50 * u, 1.6, 2.2)
    for k in range(9):
        sc.tree(P['near'], W * (k + .3) / 9, r.uniform(18, 30) * u, sc.hy + 10 * u + r.uniform(0, 30) * u)
    for k in range(6):  # 遊歩道の曲線
        y = sc.hy + 70 * u + k ** 1.5 * 26 * u
        P['near'].line([(W * x / 20, y + 14 * u * math.sin(x / 3 + k)) for x in range(21)], (1.5 + k * .6) * u, 0)


def s_kosugi(sc, P, r):
    u, W = sc.u, sc.W
    skyline(sc, P['far'], r, sc.hy, 60, 160, 30, 60, ('b', 't'))
    for x, h in ((.18, 420), (.31, 360), (.44, 470), (.8, 390)):
        sc.tower(P['mid'], W * x, 70 * u, h * u)
    sc.sawtooth(P['near'], W * .52, 230 * u, 50 * u, n=5)
    sc.chimney(P['near'], W * .6, 16 * u, 190 * u, smoke=P['smoke'])
    skyline(sc, P['near'], r, sc.hy, 30, 60, 40, 70, ('h', 'b'), x1=W * .48)
    sc.ground(P['near'], sc.hy)
    sc.waves(P['near'], sc.hy + 40 * u, sc.H, 0)


def s_shimokita(sc, P, r):
    u, W = sc.u, sc.W
    skyline(sc, P['far'], r, sc.hy - 20 * u, 40, 120, 30, 60, ('b',))
    skyline(sc, P['mid'], r, sc.hy - 34 * u, 40, 90, 26, 50, ('b', 'h'), gap=(0, 3))
    sc.train(P['near'], W * .05, W * .6, sc.hy - 4 * u)
    sc.crossing(P['near'], P['accent'], W * .74, sc.hy + 40 * u)
    sc.ground(P['near'], sc.hy)
    sc.wires(P['near'], sc.hy - 200 * u)
    for k in range(18):  # 線路
        x = W * k / 18
        P['near'].rect(x, sc.hy + 10 * u, x + 20 * u, sc.hy + 16 * u, 0)


def s_toyama(sc, P, r):
    u, W = sc.u, sc.W
    sc.mountains(P['far'], sc.hy - 110 * u, 180 * u, 7, .6, snow=True)
    skyline(sc, P['mid'], r, sc.hy, 50, 140, 40, 80, ('b',))
    sc.arcade(P['near'], W * .02, W * .3, 80 * u)
    sc.tram(P['near'], W * .4, 260 * u, sc.hy, wire=P['near'])
    sc.ground(P['near'], sc.hy)
    sc.floor(P['near'], W * .55)


def s_ota(sc, P, r):
    u, W = sc.u, sc.W
    skyline(sc, P['far'], r, sc.hy, 80, 200, 40, 80, ('b', 's'))
    sc.airplane(P['mid'], W * .3, sc.hy - 330 * u, 1.6 * u, -10)
    skyline(sc, P['near'], r, sc.hy, 40, 70, 50, 80, ('f', 'f', 'h'), gap=(2, 10))
    sc.slab(P['near'], W * .66, 150 * u, 180 * u)
    sc.chimney(P['near'], W * .14, 14 * u, 140 * u, smoke=P['smoke'])
    sc.ground(P['near'], sc.hy)
    sc.floor(P['near'], W * .4)


def s_toyosu(sc, P, r):
    u, W = sc.u, sc.W
    for x, h in ((.48, 380), (.56, 450), (.64, 340), (.72, 410), (.86, 300)):
        sc.tower(P['far'], W * x, 60 * u, h * u)
    sc.crane(P['mid'], W * .16, 230 * u)
    sc.gastank(P['mid'], W * .36, 70 * u)
    skyline(sc, P['mid'], r, sc.hy, 30, 60, 60, 90, ('b',), x0=W * .45)
    sc.ground(P['near'], sc.hy)
    sc.waves(P['near'], sc.hy + 6 * u, sc.H, 0)
    P['near'].rect(0, sc.hy - 4 * u, W, sc.hy + 4 * u)


def s_logistics(sc, P, r):
    u, W = sc.u, sc.W
    sc.hills(P['far'], sc.hy - 20 * u, 40 * u, 2)
    sc.warehouse(P['mid'], W * .3, W * .62, 210 * u)
    sc.highway(P['near'], sc.hy - 120 * u, 22 * u, 7)
    skyline(sc, P['near'], r, sc.hy, 40, 70, 50, 70, ('h',), gap=(8, 30), x1=W * .3)
    sc.truck(P['near'], W * .5, 150 * u, sc.hy)
    sc.truck(P['near'], W * .76, 150 * u, sc.hy)
    sc.ground(P['near'], sc.hy)
    sc.floor(P['near'], W * .62, rays=10, rows=6)


def s_kyoto(sc, P, r):
    u, W = sc.u, sc.W
    sc.mountains(P['far'], sc.hy - 40 * u, 150 * u, 5, .9)
    sc.pagoda(P['mid'], W * .7, 90 * u, 330 * u, sc.hy)
    sc.slab(P['mid'], W * .15, 120 * u, 190 * u)
    skyline(sc, P['near'], r, sc.hy, 55, 75, 50, 80, ('m',), gap=(0, 2))
    sc.ground(P['near'], sc.hy)
    for k in range(7):  # 石畳の通り（奥へ細くなる目地）
        y = sc.hy + 14 * u + k ** 1.7 * 12 * u
        P['near'].rect(0, y, W, y + (1.5 + k * .6) * u, 0)


def s_yubari(sc, P, r):
    u, W = sc.u, sc.W
    sc.mountains(P['far'], sc.hy - 30 * u, 240 * u, 5, .8, snow=True)
    sc.headframe(P['mid'], W * .62, 120 * u, 260 * u)
    for k in range(3):
        sc.slab(P['mid'], W * (.05 + k * .14), 110 * u, 80 * u)
    for k in range(10):
        sc.conifer(P['near'], W * (k + r.random() * .5) / 10, 40 * u, r.uniform(70, 120) * u)
    sc.ground(P['near'], sc.hy)
    sc.floor(P['near'], W * .66, rays=8, rows=7)
    for k in range(140):  # 雪
        y = r.uniform(sc.hy + 10 * u, sc.H)
        rr = (1.5 + (y - sc.hy) / (sc.H - sc.hy) * 4) * u
        P['near'].ellipse(r.uniform(0, W), y, rr, rr * .8, 0)


def s_kitahiroshima(sc, P, r):
    u, W = sc.u, sc.W
    sc.hills(P['far'], sc.hy - 40 * u, 60 * u, 1.5)
    sc.ballpark(P['mid'], W * .38, 420 * u, 210 * u)
    for k in range(22):
        x = W * k / 22 + r.uniform(-10, 10) * u
        if W * .36 < x < W * .38 + 430 * u:
            continue
        sc.conifer(P['near'], x, 46 * u, r.uniform(110, 170) * u)
    sc.ground(P['near'], sc.hy)
    sc.floor(P['near'], W * .55, rays=12, rows=8)


def s_nagoya(sc, P, r):
    u, W = sc.u, sc.W
    skyline(sc, P['far'], r, sc.hy, 80, 220, 40, 70, ('b',))
    sc.tower(P['mid'], W * .5, 90 * u, 520 * u)
    sc.tower(P['mid'], W * .62, 80 * u, 470 * u)
    sc.bldg(P['mid'], W * .46, 260 * u, 110 * u)
    skyline(sc, P['near'], r, sc.hy, 30, 60, 30, 50, ('h', 'b'), gap=(0, 4))
    sc.ground(P['near'], sc.hy)
    sc.floor(P['near'], W * .56)


def s_umekita(sc, P, r):
    u, W = sc.u, sc.W
    skyline(sc, P['far'], r, sc.hy, 160, 320, 50, 80, ('b', 't'))
    for x in range(14):
        sc.tree(P['mid'], W * (x + .5) / 14, r.uniform(30, 52) * u, sc.hy)
    sc.hills(P['near'], sc.hy + 40 * u, 30 * u, 1.2)
    for k in range(8):
        sc.tree(P['near'], W * (k + .4) / 8, r.uniform(40, 70) * u, sc.hy + 60 * u)
    for k in range(5):  # 芝生の刈り目
        y = sc.hy + 80 * u + k ** 1.6 * 22 * u
        P['near'].rect(0, y, W, y + (2 + k) * u, 0)


def s_tenjin(sc, P, r):
    u, W = sc.u, sc.W
    sc.airplane(P['near'], W * .4, sc.hy - 400 * u, 2.6 * u, -6)
    skyline(sc, P['far'], r, sc.hy, 130, 200, 50, 90, ('b',))
    skyline(sc, P['mid'], r, sc.hy, 60, 110, 40, 80, ('b',), gap=(0, 4))
    sc.bldg(P['near'], W * .1, 140 * u, 260 * u, roof='step')
    sc.ground(P['near'], sc.hy)
    sc.floor(P['near'], W * .3)
    y = sc.hy - 300 * u
    for k in range(40):
        P['accent'].rect(W * k / 40, y, W * k / 40 + W / 80, y + 3 * u)


def s_kikuyo(sc, P, r):
    u, W = sc.u, sc.W
    sc.mountains(P['far'], sc.hy - 40 * u, 140 * u, 3, .9)
    sc.bldg(P['mid'], W * .4, 400 * u, 120 * u, win=False)
    for k in range(6):  # 工場の設備
        P['mid'].rect(W * .42 + k * 60 * u, sc.hy - 160 * u, W * .42 + k * 60 * u + 30 * u, sc.hy - 120 * u)
    sc.chimney(P['mid'], W * .8, 14 * u, 200 * u, smoke=P['smoke'])
    sc.ground(P['near'], sc.hy + 4 * u)
    for row in range(9):  # キャベツ
        y = sc.hy + 16 * u + row ** 1.6 * 9 * u
        rr = (5 + row * 3.4) * u
        x = -r.random() * rr * 3
        while x < W:
            P['accent'].ellipse(x, y, rr, rr * .62)
            x += rr * 2.9


def s_naha(sc, P, r):
    u, W = sc.u, sc.W
    skyline(sc, P['far'], r, sc.hy, 100, 240, 40, 80, ('b', 't'))
    for x in (.12, .3, .62, .88):
        sc.palm(P['mid'], W * x, 190 * u)
    sc.fence(P['near'], 0, W, 120 * u, sc.hy + 10 * u)
    sc.ground(P['near'], sc.hy + 10 * u)
    sc.floor(P['near'], W * .5)


SCENES = {k[2:]: v for k, v in globals().items() if k.startswith('s_')}

# ---------------------------------------------------------------- 画風：構成主義・木版

STYLE_NAMES = {'screen': 'シルクスクリーン', 'kosei': '構成主義（ソ連ポスター風）', 'mokuhan': '木版（浮世絵風）', 'noir': 'フィルム・ノワール'}
EXTRA_STYLES = {}  # 作風キー → 描画関数（下で登録）


def scene_masks(spec, W, H, seed, horizon):
    rng = random.Random(seed)
    sc = Scene(W, H, seed, horizon)
    sc.r = rng
    plates = {k: Plate(W, H) for k in ('sun', 'far', 'mid', 'near', 'smoke', 'accent')}
    SCENES[spec['scene']](sc, plates, rng)
    return sc, {k: p.mask() for k, p in plates.items()}


def rot(a, deg, cx, cy, scale=1.0):
    """マスクを (cx, cy) を中心に拡大・回転（deg>0 で反時計回り＝右が上がる）"""
    H, W = a.shape
    im = Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8))
    if scale != 1.0:
        big = im.resize((int(W * scale), int(H * scale)), Image.BICUBIC)
        canvas = Image.new('L', (W, H), 0)
        canvas.paste(big, (int(cx - cx * scale), int(cy - cy * scale)))
        im = canvas
    im = im.rotate(deg, resample=Image.BICUBIC, center=(cx, cy))
    return np.asarray(im, dtype=np.float32) / 255.0


def text_mask(W, H, s, font, xy, anchor='mm', stroke=0, angle=0):
    p = Plate(W, H)
    p.text(xy, s, font, anchor=anchor, stroke=stroke)
    m = p.mask()
    return rot(m, angle, xy[0], xy[1]) if angle else m


def kosei_wedge(spec, W, H, text, seed, rng, nrng, u, k, RED, BLACK, ACC):
    """構成主義の別の構図：画面を斜めに黒と生成りに割り、赤い楔が黒い側へ突き刺さる（リシツキー風）。
    街のシルエットは境目をまたぐと色が反転する"""
    portrait = H > W
    yl, yr = (H * .58, H * .2) if portrait else (H * .78, H * .12)  # 境目の左端・右端の高さ
    D = Plate(W, H)
    D.poly([(0, 0), (W, 0), (W, yr), (0, yl)])
    Dm = D.mask()
    # 赤い楔：右の縁から左上へ、境目を越えて黒の中へ
    wedge = Plate(W, H)
    ax, ay = (W * .16, H * .36) if portrait else (W * .3, H * .3)
    wedge.poly([(ax, ay), (W * 1.02, H * (.47 if portrait else .5)), (W * 1.02, H * (.66 if portrait else .8))])
    wm = wedge.mask()
    # 境目に沿った細い3本線
    stripes = Plate(W, H)
    for j in range(3):
        off = (18 + j * 14) * u
        stripes.line([(0, yl + off), (W, yr + off)], 4 * u)
    sc, M = scene_masks(spec, W, H, seed, .86 if portrait else .9)
    sil = np.maximum(M['mid'], M['near'])
    farm = M['far'] * halftone(np.full((H, W), .38, np.float32), 5 * u * 1.6, 15)
    knock = sil * Dm * (1 - wm)  # 黒の中の街は紙の色で抜く
    extra = []
    yrs_m = 0
    if text:
        ft, tl = fit_title(text['title'], W * .1, W * .8)
        y = H * .05
        for ln in tl:
            knock = np.maximum(knock, text_mask(W, H, ln, ft, (W * .07, y), anchor='la', stroke=W * .002))
            y += ft.size * 1.2
        # 年は題名の下、黒地に赤で（街のシルエットと重ならない）
        f_y = ImageFont.truetype(FONT, int(W * .07))
        y0, y1 = text['years'].split('—')
        yrs = Plate(W, H)
        yrs.text((W * .07, y + 14 * u), f'{y0}→{y1}', f_y, anchor='lt', stroke=W * .003)
        yrs_m = yrs.mask()
        bar = Plate(W, H)
        bar.rect(0, H * .93, W, H)
        f_s = ImageFont.truetype(FONT, int(W * .028))
        knock = np.maximum(knock, text_mask(W, H, text['place'], f_s, (W * .05, H * .968), anchor='lm', stroke=W * .0006))
        knock = np.maximum(knock, text_mask(W, H, text['romaji'], f_s, (W * .95, H * .968), anchor='rm', stroke=W * .0006))
        extra = [(BLACK, yrs_m * (1 - wm) * (1 - Dm)), (RED, yrs_m * Dm * (1 - wm)), (BLACK, bar.mask())]
    layers = [
        (BLACK, Dm * (1 - wm) * (1 - yrs_m)),
        (BLACK, farm * (1 - Dm) * (1 - sil) * (1 - wm)),
        (ACC, stripes.mask() * (1 - Dm) * (1 - sil) * (1 - wm)),
        (BLACK, sil * (1 - Dm) * (1 - wm)),
        (RED, wm),
    ] + extra
    return print_inks(layers, W, H, rng, nrng, k.get('paper', '#efe2c4'), u, knock=knock, misreg=4)


def render_kosei(spec, W, H, text=None, seed=0):
    """構成主義（1920年代ソ連のポスター風）：赤と黒と生成り、斜めの構図、放射線、見上げる街、太い文字"""
    rng = random.Random(seed + 7)
    nrng = np.random.default_rng(seed + 7)
    u = min(W, H) / 1000.0
    k = spec.get('kosei', {})
    vr = random.Random(seed * 3 + 1)  # 街ごとに構図を変える（向き・円の位置・放射の起点）
    side = k.get('side', vr.choice([1, -1]))
    RED, BLACK, ACC = rgb('#c4271f'), rgb('#1d1a18'), rgb(k.get('accent', vr.choice(['#d9a43a', '#d9a43a', '#9b9a91', '#4f8fa8'])))
    portrait = H > W
    ang = side * k.get('angle', vr.uniform(6, 12))
    t = math.tan(math.radians(ang))
    if k.get('layout', vr.choice(['rays', 'wedge'])) == 'wedge':
        return kosei_wedge(spec, W, H, text, seed, rng, nrng, u, k, RED, BLACK, ACC)
    # 1. 地平の一点から広がる放射線（網点）
    rays = Plate(W, H)
    vx, vy = (W * .14, H * 1.04) if portrait else (W * .1, H * 1.08)
    if side < 0:
        vx = W - vx
    n = 24
    R = max(W, H) * 2.5
    for i in range(0, n, 2):
        a0, a1 = math.radians(-100 + 100 * i / n), math.radians(-100 + 100 * (i + 1) / n)
        rays.poly([(vx, vy), (vx + R * math.cos(a0), vy + R * math.sin(a0)), (vx + R * math.cos(a1), vy + R * math.sin(a1))])
    # 2. 大きな赤い円
    disc = Plate(W, H)
    cx, cy = (W * .66, H * .34) if portrait else (W * vr.uniform(.6, .76), H * .36)
    if side < 0:
        cx = W - cx
    r = min(W, H) * (.3 if portrait else .32) * k.get('disc', vr.uniform(.8, 1.1))
    disc.ellipse(cx, cy, r, r)
    discm = disc.mask()
    # 3. 街のシルエットを傾けて、下から見上げる構図に
    sc, M = scene_masks(spec, W, H, seed, .84 if portrait else .8)
    sil = rot(np.maximum(M['mid'], M['near']), ang, W * .5, H, 1.15)
    far = rot(M['far'], ang, W * .5, H, 1.15)
    acc_m = rot(M['accent'], ang, W * .5, H, 1.15)
    # 回転で空いた右下の隅を地面で埋める
    hy2 = H - (H - sc.hy - 6 * u) * 1.15
    a = math.radians(ang)
    def R(dx, dy):
        return (W * .5 + dx * math.cos(a) + dy * math.sin(a), H - dx * math.sin(a) + dy * math.cos(a))
    wedge = Plate(W, H)
    wedge.poly([R(-2 * W, hy2 - H), R(2 * W, hy2 - H), R(2 * W, H * 2), R(-2 * W, H * 2)])
    sil = np.maximum(sil, wedge.mask() * (rot(np.ones((H, W), np.float32), ang, W * .5, H, 1.15) < .5))
    # 4. 斜めの赤い帯
    band = Plate(W, H)
    by, bh = (H * .6, H * .085) if portrait else (H * .3, H * .09)
    band.poly([(-W * .1, by + W * .6 * t), (W * 1.1, by - W * .6 * t), (W * 1.1, by - W * .6 * t + bh), (-W * .1, by + W * .6 * t + bh)])
    bandm = band.mask()
    knock = np.zeros((H, W), np.float32)
    extra = []
    if text:
        # 題名は帯の中に紙の色で抜く
        title = text['title']
        f_t = ImageFont.truetype(FONT, int(bh * .6))
        L = f_t.getlength(title)
        if L > W * .88:  # 帯に入りきらなければ文字を小さく
            f_t = ImageFont.truetype(FONT, int(bh * .6 * W * .88 / L))
        knock = np.maximum(knock, text_mask(W, H, title, f_t, (W * .5, by + bh / 2), stroke=W * .002, angle=ang))
        # 年は左上に大きく、黒で
        f_y = ImageFont.truetype(FONT, int(W * .15))
        y0, y1 = text['years'].split('—')
        yrs = Plate(W, H)
        yx, ya = (W * .06, 'la') if side > 0 else (W * .94, 'ra')
        yrs.text((yx, H * .05), y0, f_y, anchor=ya, stroke=W * .004)
        yrs.text((yx, H * .05 + f_y.size * 1.05), '→' + y1, f_y, anchor=ya, stroke=W * .004)
        # 下の黒い帯に場所を抜く
        bar = Plate(W, H)
        bar.rect(0, H * .93, W, H)
        f_s = ImageFont.truetype(FONT, int(W * .028))
        knock = np.maximum(knock, text_mask(W, H, text['place'], f_s, (W * .05, H * .968), anchor='lm', stroke=W * .0006))
        knock = np.maximum(knock, text_mask(W, H, text['romaji'], f_s, (W * .95, H * .968), anchor='rm', stroke=W * .0006))
        extra = [(BLACK, yrs.mask() * (1 - discm * 0)), (BLACK, bar.mask())]
    ht = halftone(np.full((H, W), .5, np.float32), 6 * u * 1.6, 45)
    layers = [
        (ACC, rays.mask() * ht * (1 - discm) * (1 - sil)),
        (RED, discm * (1 - sil)),
        (BLACK, far * halftone(np.full((H, W), .38, np.float32), 5 * u * 1.6, 15) * (1 - sil)),
        (BLACK, sil * (1 - bandm)),
        (ACC, acc_m * (1 - bandm)),
        (RED, bandm),
    ] + extra
    return print_inks(layers, W, H, rng, nrng, k.get('paper', '#efe2c4'), u, knock=knock, misreg=4)


def vtext(p, x, y, s, font, step=1.06):
    """縦書き（右から左へは呼び出し側で）"""
    s = s.replace('ー', '｜').replace('、', '︑').replace('（', '︵').replace('）', '︶')
    for ch in s:
        p.text((x, y), ch, font, anchor='mt', stroke=font.size * .02)
        y += font.size * step
    return y


def render_mokuhan(spec, W, H, text=None, seed=0):
    """木版（浮世絵風）：一文字ぼかしの空、すやり霞、輪郭線、木目、縦書きの題箋"""
    rng = random.Random(seed + 11)
    nrng = np.random.default_rng(seed + 11)
    u = min(W, H) / 1000.0
    m = spec.get('moku', {})
    SKY, MTN, SUMI, ACC, MIST, GND = (rgb(m.get(k, d)) for k, d in (
        ('sky', '#27466b'), ('mtn', '#4d6e86'), ('sumi', '#2c2725'), ('accent', '#c8442f'), ('mist', '#e7b7a3'), ('ground', '#7d8b5a')))
    portrait = H > W
    sc, M = scene_masks(spec, W, H, seed, .8 if portrait else .76)
    zoom = 1.3  # 近くに寄せて町を大きく
    M = {k: rot(v, 0, W * .5, H, zoom) for k, v in M.items()}
    hy = H - (H - sc.hy) * zoom
    yy = np.linspace(0, 1, H, dtype=np.float32)[:, None] * np.ones((1, W), np.float32)
    Y = yy * H
    # 空：上の一文字ぼかし＋地平の紅
    top = np.clip(1 - Y / (H * .3), 0, 1) ** 1.2 * .95
    blush = np.exp(-((Y - hy) / (H * .07)) ** 2) * .45 * (Y < hy)
    # 太陽（小さめ）
    sun = Plate(W, H)
    sxy = spec.get('sun', (.7, .3))
    sx = W * (.22 if (text and sxy[0] > .5) else sxy[0])  # ポスターでは題箋（右上）と重ねない
    sun.ellipse(sx, H * min(sxy[1], .3), min(W, H) * .07, min(W, H) * .07)
    # すやり霞：長い角丸の帯
    mist = Plate(W, H)
    for k in range(4):
        my = hy - H * rng.uniform(.02, .22) if k < 3 else H * rng.uniform(.14, .22)
        x0 = W * rng.uniform(-.3, .4)
        L = W * rng.uniform(.6, 1.0)
        th = H * rng.uniform(.04, .07)
        mist.ellipse(x0 + L / 2, my, L / 2, th / 2)
        mist.rect(x0 + th, my - th / 2, x0 + L - th, my + th / 2)
    mistm = np.asarray(Image.fromarray((mist.mask() * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(2 * u)), np.float32) / 255
    # 山：稜線ほど濃いぼかし
    far = M['far'] * (1 - mistm * .95)
    mt_grad = np.clip((hy - Y) / (H * .25), 0, 1) * .6 + .3
    # 町：墨、地面は別の色でぼかす
    mid = M['mid'] * (1 - mistm * .9)
    near = M['near']
    above = (Y < hy + 2 * u).astype(np.float32)
    town = np.maximum(mid, near * above)
    # 地面は線を入れず、手前ほど濃くなるぼかしだけ（浮世絵の地面）
    ground = (1 - above) * (0.22 + 0.55 * np.clip((Y - hy) / (H - hy + 1), 0, 1) ** 1.3)
    # 輪郭線（主版）：シルエットの縁を細く
    union = np.maximum(np.maximum(M['mid'], M['near'] * above), (M['far'] > .5).astype(np.float32))
    ui = Image.fromarray((union * 255).astype(np.uint8))
    edge = (np.asarray(ui.filter(ImageFilter.MaxFilter(3)), np.float32) - np.asarray(ui.filter(ImageFilter.MinFilter(3)), np.float32)) / 255
    knock = None
    extra = []
    if text:
        # 右上に縦書きの題箋（黄色の短冊＋墨の文字）と朱の落款
        f = ImageFont.truetype(FONT, int(W * .06))
        title = text['title']
        if len(title) <= 9:
            cols = [title]
        else:  # 助詞・読点の直後で、なるべく半分に近いところで折る
            cut = min((i for i in range(2, len(title) - 1) if title[i - 1] in '、のがにでをとはへ') or [len(title) // 2], key=lambda i: abs(i - len(title) / 2))
            cols = [title[:cut], title[cut:]]
        bw = f.size * 1.35 * len(cols) + f.size * .6
        bh = f.size * 1.06 * max(len(c) for c in cols) + f.size * 1.0
        bx1, by0 = W * .93, H * .05
        tan = Plate(W, H)
        tan.rect(bx1 - bw, by0, bx1, by0 + bh)
        frame = Plate(W, H)
        frame.rect(bx1 - bw, by0, bx1, by0 + bh)
        frame.rect(bx1 - bw + 3 * u, by0 + 3 * u, bx1 - 3 * u, by0 + bh - 3 * u, 0)
        tx = Plate(W, H)
        for i, c in enumerate(cols):
            vtext(tx, bx1 - f.size * .95 - i * f.size * 1.35, by0 + f.size * .5, c, f)
        seal = Plate(W, H)
        ss = W * .06
        seal.rect(bx1 - bw - ss - 10 * u, by0 + bh - ss, bx1 - bw - 10 * u, by0 + bh)
        f2 = ImageFont.truetype(FONT, int(ss * .34))
        y0, y1 = text['years'].split('—')
        seal.text((bx1 - bw - 10 * u - ss / 2, by0 + bh - ss * .72), y0, f2, v=0, anchor='mm')
        seal.text((bx1 - bw - 10 * u - ss / 2, by0 + bh - ss * .3), y1, f2, v=0, anchor='mm')
        fs = ImageFont.truetype(FONT, int(W * .028))
        knock = text_mask(W, H, text['place'], fs, (W * .05, H * .965), anchor='lm')
        top *= 1 - tan.mask()
        extra = [(rgb('#f0d98a'), tan.mask()), (SUMI, frame.mask()), (SUMI, tx.mask()), (ACC, seal.mask())]
    layers = [
        (SKY, top * (1 - sun.mask())),
        (rgb(m.get('blush', '#e9a07f')), blush * (1 - union)),
        (ACC, sun.mask() * (1 - union)),
        (MTN, far * mt_grad),
        (MIST, mistm * .6 * (Y < hy + 4 * u)),
        (SUMI, town * .92),
        (ACC, M['accent'] * .9),
        (GND, ground),
        (SUMI, edge * .9),
    ] + extra
    return print_inks(layers, W, H, rng, nrng, m.get('paper', '#f2e6cb'), u, knock=knock, misreg=2, woodgrain=True, rough=False)


# ---------------------------------------------------------------- 作風を増やす（街からの連想）

def ygrid(W, H):
    return np.linspace(0, H, H, dtype=np.float32)[:, None] * np.ones((1, W), np.float32)


def blur(a, r):
    im = Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(r))
    return np.asarray(im, np.float32) / 255.0


def edges(a, w=3):
    im = Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8))
    return np.clip((np.asarray(im.filter(ImageFilter.MaxFilter(w)), np.float32) - np.asarray(im.filter(ImageFilter.MinFilter(w)), np.float32)) / 255, 0, 1)


def render_noir(spec, W, H, text=None, seed=0):
    """フィルム・ノワール：夜の街、ブラインド越しの光、雨、濡れた路面の照り返し、街灯の下の人影"""
    rng = random.Random(seed + 21)
    nrng = np.random.default_rng(seed + 21)
    u = min(W, H) / 1000.0
    n = spec.get('noir', {})
    INK, ACC = rgb('#121212'), rgb(n.get('accent', '#b3262b'))
    portrait = H > W
    sc, M = scene_masks(spec, W, H, seed, .6 if portrait else .62)
    zoom = 1.3
    M = {k: rot(v, 0, W * .5, sc.hy, zoom) for k, v in M.items()}
    hy = sc.hy
    Y = ygrid(W, H)
    side = 1 if rng.random() < .5 else -1
    # 空：上ほど暗く、地平は街明かりでかすむ
    D = np.where(Y < hy, .92 - .55 * np.exp(-((Y - hy) / (H * .13)) ** 2), 0)
    # 遠景は灰色、街は黒（窓は抜けて光る）
    above = (Y < hy + 2 * u).astype(np.float32)
    city = np.maximum(M['mid'], M['near'] * above)
    D = np.maximum(D, M['far'] * .7)
    # 霧の帯（地平）は空と遠景だけにかける
    fog = np.exp(-((Y - hy + H * .03) / (H * .035)) ** 2) * .45
    D = D * (1 - fog)
    D = D * (1 - city) + city * .97
    # 窓の明かり：建物の外形の中で、抜けている所を明るく（ところどころ消灯）
    ci = Image.fromarray((city * 255).astype(np.uint8))
    k = max(3, int(9 * u) | 1)
    closed = np.asarray(ci.filter(ImageFilter.MaxFilter(k)).filter(ImageFilter.MinFilter(k)), np.float32) / 255
    win = np.clip(closed - city, 0, 1) * (Y < hy)
    off = (noise(W, H, 16 * u, nrng) > .6).astype(np.float32)
    D = D * (1 - win) + win * (.12 + .75 * off)
    # 地面：濡れたアスファルト。街の明かり（空と窓）が縦に伸びて映る
    band = np.clip((hy - Y) / (H * .25), 0, 1) * above  # 地平線のすぐ上
    lit = (1 - D) * band
    refl = np.zeros_like(D)
    rows = int(min(H - hy - 1, hy))
    if rows > 2:
        src = lit[int(hy) - rows:int(hy), :][::-1]
        streak = noise(W, rows, 2, nrng) ** 1.5
        stretch = np.asarray(Image.fromarray((src * 255).astype(np.uint8)).resize((W, rows), Image.BICUBIC), np.float32) / 255
        refl[int(hy):int(hy) + rows, :] = blur(stretch, 1.5) * (.35 + .65 * np.asarray(Image.fromarray((streak * 255).astype(np.uint8)).resize((W, rows)), np.float32) / 255)
    ground = (Y >= hy).astype(np.float32)
    D = D * (1 - ground) + ground * np.clip(.9 - refl * .75, 0, 1)
    # ブラインド越しの光（斜めの縞を明るく）
    blinds = Plate(W, H)
    ang = math.radians(-32 * side)
    bx = W * (.15 if side > 0 else .85)
    for k in range(7):
        off = k * 34 * u
        L = max(W, H) * 1.6
        x0, y0 = bx - side * W * .3, -H * .12 + off
        dx, dy = L * math.cos(ang) * side, -L * math.sin(ang) * side
        p = [(x0, y0), (x0 + dx, y0 + dy), (x0 + dx, y0 + dy + 16 * u), (x0, y0 + 16 * u)]
        blinds.poly(p)
    bl = blur(blinds.mask(), 2 * u) * np.clip(1 - Y / (H * .9), 0, 1) * .3
    D = D * (1 - bl)
    # 街灯と人影
    lx = W * (.74 if side > 0 else .26)
    base = H * (.93 if portrait else .95)
    lh = H * (.42 if portrait else .5)
    cone = Plate(W, H)
    cone.poly([(lx - 6 * u, base - lh + 8 * u), (lx + 6 * u, base - lh + 8 * u), (lx + 150 * u, base), (lx - 150 * u, base)])
    conem = blur(cone.mask(), 10 * u) * .55
    pool = Plate(W, H)
    pool.ellipse(lx, base, 170 * u, 26 * u)
    D = D * (1 - conem) * (1 - blur(pool.mask(), 8 * u) * .6)
    fig = Plate(W, H)
    fig.rect(lx - 2.5 * u, base - lh, lx + 2.5 * u, base)  # 柱
    fig.poly([(lx - 12 * u, base - lh), (lx + 12 * u, base - lh), (lx + 8 * u, base - lh + 10 * u), (lx - 8 * u, base - lh + 10 * u)])
    fx = lx - side * 60 * u
    fs = H * (.16 if portrait else .2)  # 人の背丈
    fig.poly([(fx - fs * .13, base), (fx + fs * .13, base), (fx + fs * .1, base - fs * .72), (fx - fs * .1, base - fs * .72)])  # コート
    fig.ellipse(fx, base - fs * .8, fs * .065, fs * .08)
    fig.ellipse(fx, base - fs * .86, fs * .13, fs * .025)  # 帽子のつば
    fig.rect(fx - fs * .065, base - fs * .95, fx + fs * .065, base - fs * .86)
    fig.poly([(fx - fs * .13, base), (fx + fs * .13, base), (fx - side * fs * 1.6, base + fs * .12), (fx - side * fs * 1.8, base + fs * .06)])  # 長い影
    D = np.maximum(D, fig.mask())
    glow = Plate(W, H)
    glow.ellipse(lx, base - lh + 12 * u, 10 * u, 7 * u)
    # 雨：細い斜線を明るく
    rain = Plate(W, H)
    for _ in range(int(900 * W * H / 1.44e6)):
        x, y = rng.uniform(-50, W), rng.uniform(0, H)
        L = rng.uniform(12, 30) * u
        rain.line([(x, y), (x + L * .28 * side, y + L)], .9 * u)
    D = D * (1 - rain.mask() * .45)
    # 周辺減光
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    vig = ((xx / W - .5) ** 2 + (yy / H - .5) ** 2) * 1.6
    D = np.clip(D + vig * .35, 0, 1)
    knock = None
    extra = [(ACC, glow.mask())]
    if text:
        f = ImageFont.truetype(FONT, int(W * .095))
        f_t, lines = fit_title(text['title'], W * .1, W * .86)
        t = Plate(W, H)
        y = H * .08
        for ln in lines:
            t.text((W * .5, y), ln, f_t, anchor='mt', stroke=W * .003)
            y += f_t.size * 1.15
        knock = t.mask()
        cr = Plate(W, H)
        fs2 = ImageFont.truetype(FONT, int(W * .03))
        fs3 = ImageFont.truetype(FONT, int(W * .022))
        cr.text((W * .5, y + W * .02), text['romaji'], fs2, anchor='mt')
        cr.text((W * .5, H * .955), f"主演 あなた　舞台 {text['place']}　{text['years']}", fs3, anchor='ms')
        knock = np.maximum(knock, cr.mask() * .85)
        line = Plate(W, H)
        line.rect(W * .42, y - f_t.size * .05, W * .58, y - f_t.size * .05 + 4 * u)
        extra.append((ACC, line.mask()))
    layers = [(INK, D)] + extra
    img = print_inks(layers, W, H, rng, nrng, n.get('paper', '#ebe6da'), u, knock=knock, misreg=1, rough=False)
    # フィルムの粒子を強めに
    a = np.asarray(img, np.float32) / 255
    a *= (0.9 + 0.2 * nrng.random((H, W)).astype(np.float32))[:, :, None]
    return Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8), 'RGB')


EXTRA_STYLES['noir'] = render_noir


def gear(p, cx, cy, r, teeth=12, w=2, v=255):
    pts = []
    for i in range(teeth * 4 + 1):
        a = 2 * math.pi * i / (teeth * 4)
        rr = r * (1.0 if (i // 2) % 2 == 0 else .84)
        pts.append((cx + rr * math.cos(a), cy + rr * math.sin(a)))
    p.line(pts, w, v)
    p.d.ellipse([(cx - r * .3) * p.SS, (cy - r * .3) * p.SS, (cx + r * .3) * p.SS, (cy + r * .3) * p.SS], outline=v, width=int(w * p.SS))


def arrow_dim(p, a, b, w, label, font, v=255, off=(0, 0)):
    """寸法線（両端に矢印、中央に寸法）"""
    p.line([a, b], w, v)
    ang = math.atan2(b[1] - a[1], b[0] - a[0])
    for (x, y), s in ((a, 1), (b, -1)):
        L = 10 * w
        for d in (-.35, .35):
            p.line([(x, y), (x + s * L * math.cos(ang + d), y + s * L * math.sin(ang + d))], w, v)
    mx, my = (a[0] + b[0]) / 2 + off[0], (a[1] + b[1]) / 2 + off[1]
    p.text((mx, my), label, font, v=v, anchor='mm')


def render_blueprint(spec, W, H, text=None, seed=0):
    """設計図（青焼き）：方眼、白い線の立面図、寸法線、歯車、表題欄と検図の朱印"""
    rng = random.Random(seed + 31)
    nrng = np.random.default_rng(seed + 31)
    u = min(W, H) / 1000.0
    BLUE, RED = rgb('#1f4e8c'), rgb('#c8352d')
    portrait = H > W
    sc, M = scene_masks(spec, W, H, seed, .66 if portrait else .7)
    M = {k: rot(v, 0, W * .5, sc.hy, 1.15) for k, v in M.items()}
    hy = sc.hy
    Y = ygrid(W, H)
    above = (Y < hy).astype(np.float32)
    city = np.maximum(M['mid'], M['near'] * above)
    lines = Plate(W, H)
    # 方眼（細・太）
    grid = np.zeros((H, W), np.float32)
    g = 20 * u
    xs = np.arange(W)[None, :] % g < 1.0
    ys = np.arange(H)[:, None] % g < 1.0
    grid = np.maximum(grid, (xs | ys).astype(np.float32) * .22)
    G = g * 5
    xs = np.arange(W)[None, :] % G < 1.6
    ys = np.arange(H)[:, None] % G < 1.6
    grid = np.maximum(grid, (xs | ys).astype(np.float32) * .4)
    # 立面図：輪郭線と窓の線、遠景は点線ぎみに
    outline = np.maximum(edges(city, 3), edges(M['far'], 3) * .5 * (noise(W, H, 3 * u, nrng) > .45))
    lines.rect(0, hy, W, hy + 2.2 * u)  # GL
    f = ImageFont.truetype(FONT, int(18 * u))
    lines.text((W * .03, hy + 14 * u), 'GL±0', f)
    # いちばん高い所に高さの寸法
    colmax = np.where(city.max(axis=0) > .5, np.argmax(city > .5, axis=0), H)
    xi = int(np.argmin(colmax))
    top = colmax[xi]
    if top < hy - 40 * u:
        xd = min(W - 40 * u, xi + 50 * u)
        arrow_dim(lines, (xd, top), (xd, hy), 1.6 * u, f"H={int((hy - top) / u * .25)}m", f, off=(34 * u, 0))
        lines.line([(xi, top), (xd + 8 * u, top)], 1 * u)
    arrow_dim(lines, (W * .1, hy + 60 * u), (W * .9, hy + 60 * u), 1.6 * u, f"L={int(W * .8 / u * .25)}m", f, off=(0, -14 * u))
    # 歯車（町工場）
    gr = min(W, H) * .12
    gear(lines, W * .86, H * .2, gr, 14, 2.2 * u)
    gear(lines, W * .86 - gr * 1.55, H * .2 + gr * .7, gr * .62, 10, 2.2 * u)
    lines.line([(W * .86 - gr * 1.4, H * .2), (W * .86 + gr * 1.4, H * .2)], .9 * u)
    lines.line([(W * .86, H * .2 - gr * 1.4), (W * .86, H * .2 + gr * 1.4)], .9 * u)
    stamp = Plate(W, H)
    if text:
        # 表題欄
        bw, bh = W * .62, H * .16
        x0, y0 = W * .95 - bw, H * .95 - bh
        lines.d.rectangle([x0 * 2, y0 * 2, (x0 + bw) * 2, (y0 + bh) * 2], outline=255, width=int(3 * u * 2))
        rows = [('図名', text['title']), ('場所', text['place']), ('年', text['years']), ('縮尺', '1:500　図番 ' + text['romaji'].split(',')[0][:12])]
        rh = bh / len(rows)
        fl = ImageFont.truetype(FONT, int(rh * .42))
        for i, (k, v) in enumerate(rows):
            yy = y0 + i * rh
            if i:
                lines.line([(x0, yy), (x0 + bw, yy)], 1.4 * u)
            lines.text((x0 + 10 * u, yy + rh / 2), k, fl, anchor='lm')
            fv = fl
            if fv.getlength(v) > bw * .8:
                fv = ImageFont.truetype(FONT, max(8, int(fl.size * bw * .8 / fv.getlength(v))))
            lines.text((x0 + bw * .17, yy + rh / 2), v, fv, anchor='lm')
        lines.line([(x0 + bw * .15, y0), (x0 + bw * .15, y0 + bh)], 1.4 * u)
        # 大きな題名（左上）
        ft, tl = fit_title(text['title'], W * .095, W * .6)
        yy = H * .06
        for ln in tl:
            lines.text((W * .05, yy), ln, ft, stroke=W * .0012)
            yy += ft.size * 1.2
        # 検図の朱印
        sx, sy, sr = x0 - 50 * u, y0 + bh * .5, 34 * u
        stamp.d.ellipse([(sx - sr) * 2, (sy - sr) * 2, (sx + sr) * 2, (sy + sr) * 2], outline=255, width=int(4 * u * 2))
        stamp.text((sx, sy), '検図', ImageFont.truetype(FONT, int(sr * .7)), anchor='mm', stroke=u)
    knock = np.clip(np.maximum.reduce([grid, outline * .95, lines.mask(), stamp.mask()]), 0, 1)
    vary = .9 + .1 * noise(W, H, 200 * u, nrng)
    layers = [(BLUE, np.ones((H, W), np.float32) * vary * (1 - knock))]
    img = print_inks(layers, W, H, rng, nrng, '#f3f4ef', u, misreg=0, rough=False)
    return print_over(img, [(RED, stamp.mask() * .9)], rng, nrng, u)


def print_over(img, layers, rng, nrng, u):
    """刷り上がりの上にさらに版を重ねる（印や差し色）"""
    a = np.asarray(img, np.float32) / 255
    H, W = a.shape[:2]
    for col, m in layers:
        m = shift(m, rng.randint(-2, 2), rng.randint(-2, 2)) * (0.85 + .15 * noise(W, H, 4 * u, nrng))
        a *= 1 - m[:, :, None] * (1 - col[None, None, :])
    return Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8), 'RGB')


def icon_truck(p, x, y, s):
    p.rect(x, y - s * .62, x + s * .68, y - s * .12)
    p.poly([(x + s * .71, y - s * .12), (x + s * .71, y - s * .48), (x + s * .88, y - s * .48), (x + s, y - s * .3), (x + s, y - s * .12)])
    for wx in (x + s * .17, x + s * .85):
        p.ellipse(wx, y - s * .08, s * .09, s * .09)


def icon_house(p, x, y, s):
    p.poly([(x + s * .1, y), (x + s * .1, y - s * .5), (x + s * .5, y - s * .85), (x + s * .9, y - s * .5), (x + s * .9, y)])
    p.rect(x + s * .42, y - s * .3, x + s * .58, y, 0)


def icon_box(p, x, y, s):
    p.rect(x + s * .1, y - s * .7, x + s * .9, y)
    p.rect(x + s * .45, y - s * .7, x + s * .55, y - s * .35, 0)


def icon_tree(p, x, y, s):
    p.ellipse(x + s * .5, y - s * .58, s * .3, s * .3)
    p.rect(x + s * .45, y - s * .3, x + s * .55, y)


def render_isotype(spec, W, H, text=None, seed=0):
    """アイソタイプ（ノイラートの絵ことば）：同じ形の記号を並べて変化を数で見せる"""
    rng = random.Random(seed + 41)
    nrng = np.random.default_rng(seed + 41)
    u = min(W, H) / 1000.0
    RED, BLACK, BLUE, GREEN = rgb('#d0402b'), rgb('#26231f'), rgb('#2d5f8b'), rgb('#4f8a4a')
    P = {k: Plate(W, H) for k in ('red', 'black', 'blue', 'green')}
    portrait = H > W
    if text:
        ft, tl = fit_title(text['title'], W * .085, W * .86)
        y = H * .05
        for ln in tl:
            P['black'].text((W * .07, y), ln, ft, stroke=W * .0015)
            y += ft.size * 1.2
        f2 = ImageFont.truetype(FONT, int(W * .03))
        P['red'].rect(W * .07, y + 6 * u, W * .2, y + 12 * u)
        y += 30 * u
        y0, y1 = text['years'].split('—')
        s = W * .072
        rows = [(y0, [('house', 'blue', 9), ('tree', 'green', 5)]), ('', [('house', 'blue', 7), ('truck', 'red', 4)]), (y1, [('house', 'blue', 5), ('truck', 'red', 11), ('box', 'black', 6)])]
        yy = y + H * .06
        for label, items in rows:
            x = W * .2
            P['black'].text((W * .07, yy - s * .3), label or '…', f2, anchor='lm')
            for kind, col, nmb in items:
                for _ in range(nmb):
                    if x > W * .94 - s:
                        x = W * .2
                        yy += s * 1.1
                    {'house': icon_house, 'tree': icon_tree, 'truck': icon_truck, 'box': icon_box}[kind](P[col], x, yy, s)
                    x += s * 1.08
            yy += s * 1.6
        fs = ImageFont.truetype(FONT, int(W * .024))
        legend = [('blue', icon_house, '住まい'), ('red', icon_truck, 'トラック'), ('black', icon_box, '倉庫の荷'), ('green', icon_tree, '緑')]
        lx = W * .07
        for col, fn, name in legend:
            fn(P[col], lx, H * .9, W * .04)
            P['black'].text((lx + W * .05, H * .89), name, fs, anchor='lm')
            lx += W * .22
        P['black'].text((W * .07, H * .955), f"{text['place']}　記号の数は変化のイメージ（統計ではありません）", fs, anchor='ls')
    else:
        # 背景：地平に巨大な倉庫、手前にトラックの列、奥に家と木の列
        hy = H * .62
        P['black'].rect(W * .25, hy - H * .3, W * .8, hy)
        for k in range(1, 5):
            P['black'].rect(W * .25, hy - H * .3 * k / 5, W * .8, hy - H * .3 * k / 5 + 4 * u, 0)
        s = 44 * u
        x = W * .02
        while x < W * .24 - s:
            icon_house(P['blue'], x, hy, s); x += s * 1.05
        x = W * .81
        while x < W - s:
            icon_tree(P['green'], x, hy, s); x += s * .9
        P['blue'].rect(0, hy, W, hy + 3 * u)
        for row in range(3):
            s = (60 + row * 30) * u
            y = hy + 30 * u + (row + 1) * s * 1.05
            x = -rng.uniform(0, s)
            while x < W:
                icon_truck(P['red'] if (row + int(x / s)) % 3 else P['black'], x, y, s); x += s * 1.25
    layers = [(BLUE, P['blue'].mask()), (GREEN, P['green'].mask()), (RED, P['red'].mask()), (BLACK, P['black'].mask())]
    return print_inks(layers, W, H, rng, nrng, '#f1eadb', u, misreg=2)


def trace_path(rng, x, y, tx, ty, step):
    """回路の配線：横・縦・45度だけで (x,y) から (tx,ty) へ"""
    pts = [(x, y)]
    while abs(tx - x) > step or abs(ty - y) > step:
        dx, dy = tx - x, ty - y
        if abs(dx) > step and abs(dy) > step and rng.random() < .5:
            m = min(abs(dx), abs(dy), step * rng.randint(1, 4))
            x += math.copysign(m, dx); y += math.copysign(m, dy)
        elif abs(dy) > abs(dx):
            y += math.copysign(min(abs(dy), step * rng.randint(1, 5)), dy)
        else:
            x += math.copysign(min(abs(dx), step * rng.randint(1, 5)), dx)
        pts.append((x, y))
    pts.append((tx, ty))
    return pts


def render_circuit(spec, W, H, text=None, seed=0):
    """回路基板：緑の基板に銅の配線とビア。畑のうねが配線になってチップ（工場）へ集まる"""
    rng = random.Random(seed + 51)
    nrng = np.random.default_rng(seed + 51)
    u = min(W, H) / 1000.0
    GREEN, COPPER, DARK = rgb('#0f5a3c'), rgb('#e3aa4e'), rgb('#101814')
    portrait = H > W
    cu = Plate(W, H)
    silk = Plate(W, H)
    dark = Plate(W, H)
    cx, cy = W * .5, H * (.55 if portrait else .5)
    cw, ch = W * (.34 if portrait else .24), H * (.18 if portrait else .3)
    # チップと足
    dark.rect(cx - cw / 2, cy - ch / 2, cx + cw / 2, cy + ch / 2)
    pins = 12
    pin_pts = []
    for i in range(pins):
        px = cx - cw / 2 + cw * (i + .5) / pins
        cu.rect(px - cw / pins * .25, cy + ch / 2, px + cw / pins * .25, cy + ch / 2 + 14 * u)
        cu.rect(px - cw / pins * .25, cy - ch / 2 - 14 * u, px + cw / pins * .25, cy - ch / 2)
        pin_pts += [(px, cy + ch / 2 + 14 * u, 1), (px, cy - ch / 2 - 14 * u, -1)]
    silk.d.ellipse([(cx - cw / 2 + 14 * u) * 2, (cy - ch / 2 + 14 * u) * 2, (cx - cw / 2 + 28 * u) * 2, (cy - ch / 2 + 28 * u) * 2], outline=255, width=int(2 * u * 2))
    fchip = ImageFont.truetype(FONT, int(min(cw, ch) * .16))
    silk.text((cx, cy), spec['romaji'].split(',')[0][:10], fchip, anchor='mm', stroke=u)
    # 配線：下（畑）からチップの下の足へ、上（山・空）から上の足へ
    step = 18 * u
    for px, py, sd in pin_pts:
        if sd > 0:
            sx, sy = px + rng.uniform(-W * .35, W * .35), H + 10
        else:
            sx, sy = px + rng.uniform(-W * .35, W * .35), -10
        pts = trace_path(rng, px, py, sx, sy, step)
        cu.line(pts, 3.2 * u)
        if rng.random() < .5:
            vx, vy = pts[len(pts) // 2]
            cu.ellipse(vx, vy, 7 * u, 7 * u)
            cu.ellipse(vx, vy, 3 * u, 3 * u, 0)
    # 畑＝丸いパッドの列（キャベツ）
    for row in range(5):
        y = H * (.86 if portrait else .84) + row * 26 * u
        x = W * .04 + (row % 2) * 16 * u
        while x < W:
            cu.ellipse(x, y, 9 * u, 9 * u)
            cu.ellipse(x, y, 4 * u, 4 * u, 0)
            x += 34 * u
    # 山（シルク印刷の線）
    hy = H * .32
    pts = [(0, hy)]
    for i in range(1, 7):
        pts.append((W * i / 6, hy - rng.uniform(.05, .16) * H * (1 if i % 2 else .4)))
    silk.line(pts, 2 * u)
    f = ImageFont.truetype(FONT, int(16 * u))
    for i in range(10):  # 部品番号
        silk.text((rng.uniform(.05, .95) * W, rng.uniform(.38, .8) * H), rng.choice(['R', 'C', 'Q', 'D']) + str(rng.randint(1, 99)), f)
    if text:
        ft, tl = fit_title(text['title'], W * .08, W * .86)
        y = H * .05
        for ln in tl:
            silk.text((W * .07, y), ln, ft, stroke=W * .0015)
            y += ft.size * 1.2
        fs = ImageFont.truetype(FONT, int(W * .03))
        silk.text((W * .07, y + 10 * u), f"REV {text['years']}", fs)
        silk.text((W * .07, H * .965), text['place'], ImageFont.truetype(FONT, int(W * .024)), anchor='ls')
    texture = noise(W, H, 2 * u, nrng)
    cum, dm = cu.mask(), dark.mask()
    layers = [(GREEN, np.full((H, W), .95, np.float32) * (.92 + .08 * texture) * (1 - cum) * (1 - dm)), (DARK, dm * .92), (COPPER, cum)]
    img = print_inks(layers, W, H, rng, nrng, '#f2efe6', u, knock=silk.mask() * .92, misreg=1)
    return img


EXTRA_STYLES.update(blueprint=render_blueprint, isotype=render_isotype, circuit=render_circuit)
STYLE_NAMES.update(blueprint='設計図（青焼き）', isotype='アイソタイプ（絵ことば）', circuit='回路基板')


def shear_text_mask(W, H, s, font, xy, shear=-.25, anchor='la', stroke=0):
    """斜体（シアー）の文字マスク"""
    m = text_mask(W, H, s, font, xy, anchor=anchor, stroke=stroke)
    im = Image.fromarray((m * 255).astype(np.uint8))
    im = im.transform((W, H), Image.AFFINE, (1, shear, -shear * xy[1], 0, 1, 0), resample=Image.BICUBIC)
    return np.asarray(im, np.float32) / 255


def render_retro(spec, W, H, text=None, seed=0):
    """レトロフューチャー（昭和の未来予想図）：エアブラシの空、輪のある星、未来の塔、高架を走る流線形の列車"""
    rng = random.Random(seed + 61)
    nrng = np.random.default_rng(seed + 61)
    u = min(W, H) / 1000.0
    NAVY, CORAL, TEAL, CREAM, SILVER = rgb('#172a4a'), rgb('#f2785c'), rgb('#2aa198'), rgb('#f6e7c1'), rgb('#9fb0c0')
    portrait = H > W
    hy = H * (.7 if portrait else .68)
    Y = ygrid(W, H)
    sky_n = np.clip(1 - Y / hy, 0, 1) ** 1.1 * .95 * (Y < hy)
    sky_c = np.exp(-((Y - hy) / (H * .16)) ** 2) * .85 * (Y < hy)
    # 星
    stars = Plate(W, H)
    for _ in range(int(160 * W * H / 1.3e6)):
        x, y = rng.uniform(0, W), rng.uniform(0, hy * .6)
        r = rng.uniform(.8, 2.2) * u
        stars.ellipse(x, y, r, r)
    # 一点透視：消失点に向かって収束する光の筋（惑星や太陽の円は置かない）
    VX = W * (.62 if portrait else .6)
    planet = Plate(W, H)
    ring = Plate(W, H)
    for i in range(14):
        a = math.radians(-170 + 160 * i / 13)
        ring.line([(VX + 30 * u * math.cos(a), hy + 30 * u * math.sin(a)), (VX + W * 1.4 * math.cos(a), hy + W * 1.4 * math.sin(a))], 1.6 * u)
    ringm = ring.mask() * (Y < hy) * .7
    # 未来の塔（シルエット＋ドーム・円盤）
    towers = Plate(W, H)
    for i in range(int(W / (70 * u))):
        x = rng.uniform(0, W)
        h = rng.uniform(.12, .42) * H
        w = rng.uniform(14, 34) * u
        towers.rect(x - w / 2, hy - h, x + w / 2, hy)
        k = rng.random()
        if k < .35:
            towers.ellipse(x, hy - h, w * 1.6, w * .45)  # 円盤
            towers.line([(x, hy - h), (x, hy - h - 40 * u)], 2 * u)
        elif k < .7:
            towers.ellipse(x, hy - h, w / 2, w / 2)  # ドーム
        for j in range(int(h / (18 * u))):
            towers.rect(x - w / 2 + 3 * u, hy - h + 10 * u + j * 18 * u, x + w / 2 - 3 * u, hy - h + 13 * u + j * 18 * u, 0)
    # 地面：遠近の格子
    floor = Plate(W, H)
    floor.rect(0, hy, W, H)
    sc = Scene(W, H, seed, hy / H)
    sc.floor(floor, VX, rays=18, rows=10)
    # 高架の軌道：左下の手前から消失点へ。橋脚は奥ほど細く、間隔も詰まる
    rail = Plate(W, H)
    train = Plate(W, H)
    A = (W * .02, H * (.98 if portrait else 1.02))
    Ag = (-W * .15, H * 1.35)
    def P_(t, a=A):
        return (a[0] + (VX - a[0]) * t, a[1] + (hy - a[1]) * t)
    def wd(t):
        return W * (.12 if portrait else .08) * (1 - t)
    ts = np.linspace(0, .985, 50)
    rail.poly([(P_(t)[0], P_(t)[1] - wd(t) * .2) for t in ts] + [(P_(t)[0], P_(t)[1] + wd(t) * .35) for t in ts[::-1]])
    for kk in range(16):
        t = 1 - .8 ** kk
        x, y = P_(t)
        gx_, gy_ = P_(t, Ag)
        pw = W * .022 * (1 - t)
        rail.rect(x - pw, y, x + pw, max(gy_, y))
    # 流線形の列車：手前から奥へ向かう（鼻先が消失点側）
    t0, t1 = .1, .55
    body = [(P_(t)[0], P_(t)[1] - wd(t) * .2) for t in np.linspace(t0, t1, 30)]
    top = [(P_(t)[0], P_(t)[1] - wd(t) * 1.5) for t in np.linspace(t0, t1, 30)]
    nose = (P_(t1 + .1)[0], P_(t1 + .1)[1] - wd(t1 + .1) * .5)
    train.poly(body + [nose] + top[::-1])
    for i in range(3, 28, 3):
        t = t0 + (t1 - t0) * i / 30
        x, y = P_(t)
        train.ellipse(x, y - wd(t) * 1.05, wd(t) * .22, wd(t) * .16, 0)
    speed = Plate(W, H)
    for k in range(6):
        o = (k - 2.5) * 14 * u
        speed.line([(P_(0)[0] - 40 * u, P_(0)[1] - wd(0) * .8 + o), (P_(t0)[0] + 10 * u, P_(t0)[1] - wd(t0) * .8 + o)], 2.4 * u)
    knock = stars.mask()
    extra = []
    if text:
        ft, tl = fit_title(text['title'], W * .095, W * .84)
        y = H * .06
        tm = np.zeros((H, W), np.float32)
        for ln in tl:
            tm = np.maximum(tm, shear_text_mask(W, H, ln, ft, (W * .08, y), stroke=W * .002))
            y += ft.size * 1.18
        cap = Plate(W, H)
        fy = ImageFont.truetype(FONT, int(W * .036))
        wcap = fy.getlength(text['years']) + 40 * u
        cap.ellipse(W * .08 + 18 * u, y + 30 * u, 18 * u, 18 * u)
        cap.ellipse(W * .08 + wcap - 18 * u, y + 30 * u, 18 * u, 18 * u)
        cap.rect(W * .08 + 18 * u, y + 12 * u, W * .08 + wcap - 18 * u, y + 48 * u)
        knock = np.maximum(knock, text_mask(W, H, text['years'], fy, (W * .08 + wcap / 2, y + 30 * u), anchor='mm'))
        knock = np.maximum(knock, text_mask(W, H, text['place'] + '　' + text['romaji'], ImageFont.truetype(FONT, int(W * .024)), (W * .5, H * .965), anchor='mm'))
        knock = np.maximum(knock, tm)
        extra = [(CORAL, cap.mask())]
    tw_m, tr_m = towers.mask(), train.mask()
    layers = [
        (NAVY, sky_n * (1 - planet.mask())),
        (CORAL, sky_c * (1 - tw_m)),
        (SILVER, ringm * (1 - tw_m)),
        (NAVY, tw_m * .9),
        (TEAL, floor.mask() * (1 - rail.mask()) * (1 - tr_m) * (1 - speed.mask())),
        (NAVY, rail.mask() * (1 - tr_m)),
        (SILVER, tr_m * .8),
        (CORAL, speed.mask()),
        (NAVY, edges(tr_m, 3) * .8),
    ] + extra
    return print_inks(layers, W, H, rng, nrng, '#f4ead2', u, knock=knock, misreg=1, rough=False)


def jag_poly(rng, x0, y0, x1, y1, j):
    """ちぎった紙の形"""
    pts = []
    n = 14
    for i in range(n + 1):
        pts.append((x0 + (x1 - x0) * i / n, y0 + rng.uniform(-j, j)))
    for i in range(n + 1):
        pts.append((x1 - (x1 - x0) * i / n, y1 + rng.uniform(-j, j)))
    return pts


def rotate_pts(pts, cx, cy, deg):
    a = math.radians(deg)
    return [(cx + (x - cx) * math.cos(a) - (y - cy) * math.sin(a), cy + (x - cx) * math.sin(a) + (y - cy) * math.cos(a)) for x, y in pts]


def render_punk(spec, W, H, text=None, seed=0):
    """パンクのコピー誌（ライブハウスのフライヤー）：コピー機の荒れ、ちぎった紙、切り抜き文字、蛍光ピンク、テープ"""
    rng = random.Random(seed + 71)
    nrng = np.random.default_rng(seed + 71)
    u = min(W, H) / 1000.0
    BLACK, PINK, GRAY = rgb('#151515'), rgb('#ff3ea5'), rgb('#b9b6ad')
    portrait = H > W
    sc, M = scene_masks(spec, W, H, seed, .7 if portrait else .72)
    Y = ygrid(W, H)
    # コピー機：街を荒い網点＋しきい値で
    city = np.maximum(M['mid'], M['near'])
    far = M['far']
    tone = np.clip(city * .95 + far * .45, 0, 1)
    tone = blur(tone, 1.2 * u)
    xer = halftone(tone, 9 * u * 1.6, 45)
    xer = np.where(city > .5, 1.0, xer)
    xer = (xer + (noise(W, H, 1.2 * u, nrng) - .5) * .5 > .5).astype(np.float32)
    toner = (nrng.random((H, W)) > .996).astype(np.float32)  # トナーの汚れ
    edge_dark = np.clip((np.abs(np.arange(W)[None, :] - W / 2) / (W / 2)) ** 6, 0, 1) * .5  # コピーの端の影
    black = np.clip(xer + toner + edge_dark, 0, 1)
    pink = Plate(W, H)
    paper_k = Plate(W, H)  # 白い紙片（黒を抜く）
    tape = Plate(W, H)
    # ちぎった紙片（ピンク・白）
    for k in range(4):
        x0 = rng.uniform(-.1, .5) * W
        y0 = rng.uniform(.1, .9) * H
        L = rng.uniform(.4, .8) * W
        th = rng.uniform(40, 90) * u
        pts = rotate_pts(jag_poly(rng, x0, y0, x0 + L, y0 + th, 5 * u), x0 + L / 2, y0 + th / 2, rng.uniform(-8, 8))
        (pink if k % 2 == 0 else paper_k).poly(pts)
    # テープ
    for cx, cy in ((W * .1, H * .06), (W * .9, H * .07), (W * .12, H * .94), (W * .88, H * .93)):
        tape.poly(rotate_pts([(cx - 50 * u, cy - 14 * u), (cx + 50 * u, cy - 14 * u), (cx + 50 * u, cy + 14 * u), (cx - 50 * u, cy + 14 * u)], cx, cy, rng.uniform(-40, 40)))
    letters_b = Plate(W, H)
    letters_w = Plate(W, H)
    if text:
        # 切り抜き文字：1文字ずつ箱に入れて、少し回す
        title = text['title']
        n = len(title)
        per = max(4, min(8, math.ceil(n / 2)))
        size = W * .82 / per
        x0, y0 = W * .09, H * .07
        for i, ch in enumerate(title):
            r, c = divmod(i, per)
            s = size * rng.uniform(.82, 1.05)
            cx, cy = x0 + c * size + size / 2, y0 + r * size * 1.15 + size / 2
            kind = rng.choice(['b', 'w', 'p'])
            box = rotate_pts([(cx - s / 2, cy - s / 2), (cx + s / 2, cy - s / 2), (cx + s / 2, cy + s / 2), (cx - s / 2, cy + s / 2)], cx, cy, rng.uniform(-9, 9))
            f = ImageFont.truetype(FONT, int(s * .78))
            tm = text_mask(W, H, ch, f, (cx, cy), stroke=s * .03, angle=rng.uniform(-10, 10))
            if kind == 'b':
                letters_b.poly(box)
                letters_w_m = tm
                paper_k.text((0, 0), '', f)
                letters_w.img.paste(255, mask=Image.fromarray((tm * 255).astype(np.uint8)).resize(letters_w.img.size))
            elif kind == 'p':
                pink.poly(box)
                letters_b.img.paste(255, mask=Image.fromarray((tm * 255).astype(np.uint8)).resize(letters_b.img.size))
            else:
                paper_k.poly(box)
                letters_b.img.paste(255, mask=Image.fromarray((tm * 255).astype(np.uint8)).resize(letters_b.img.size))
        fs = ImageFont.truetype(FONT, int(W * .045))
        y = H * .78
        paper_k.poly(rotate_pts([(W * .05, y), (W * .7, y), (W * .7, y + 70 * u), (W * .05, y + 70 * u)], W * .3, y, -3))
        letters_b.img.paste(255, mask=Image.fromarray((text_mask(W, H, f"LIVE {text['years']}", fs, (W * .08, y + 35 * u), anchor='lm', angle=3) * 255).astype(np.uint8)).resize(letters_b.img.size))
        letters_b.img.paste(255, mask=Image.fromarray((text_mask(W, H, text['place'], ImageFont.truetype(FONT, int(W * .028)), (W * .08, H * .9), anchor='lm') * 255).astype(np.uint8)).resize(letters_b.img.size))
    else:
        for i, word in enumerate(['LIVE', '踏切', 'OPEN', 'TONIGHT']):
            f = ImageFont.truetype(FONT, int(H * rng.uniform(.06, .1)))
            x, y = rng.uniform(.05, .75) * W, rng.uniform(.08, .5) * H
            (letters_b if i % 2 else letters_w).img.paste(255, mask=Image.fromarray((text_mask(W, H, word, f, (x, y), anchor='lm', angle=rng.uniform(-12, 12), stroke=2 * u) * 255).astype(np.uint8)).resize(letters_b.img.size))
    pk, wk = pink.mask(), paper_k.mask()
    lb, lw = letters_b.mask(), letters_w.mask()
    black = np.clip(black * (1 - wk) * (1 - pk) + lb, 0, 1) * (1 - lw)
    layers = [(PINK, pk * (1 - lb)), (BLACK, black), (GRAY, tape.mask() * .45)]
    return print_inks(layers, W, H, rng, nrng, '#efeee8', u, misreg=2)


EXTRA_STYLES.update(retro=render_retro, punk=render_punk)
STYLE_NAMES.update(retro='レトロフューチャー（昭和の未来予想図）', punk='パンクのコピー誌')


def render_swiss(spec, W, H, text=None, seed=0):
    """スイス・タイポグラフィ（国際様式）：格子、幾何学の形、左揃えの文字。並木の列（緑の円）と、20mの線を超える黒い柱"""
    rng = random.Random(seed + 81)
    nrng = np.random.default_rng(seed + 81)
    u = min(W, H) / 1000.0
    RED, BLACK, GREEN, GRAY = rgb('#e2231a'), rgb('#111111'), rgb('#1f8a4c'), rgb('#bdbdb6')
    portrait = H > W
    P = {k: Plate(W, H) for k in ('red', 'black', 'green', 'gray')}
    m = W * .07  # 余白
    col = (W - 2 * m) / 6  # 6列の格子
    base = H * (.78 if portrait else .8)
    # 並木：同じ大きさの円が等間隔に（奥へ並ぶのではなく、平面の繰り返し）
    r = col * .42
    for i in range(6):
        cx = m + col * (i + .5)
        P['green'].ellipse(cx, base - r * 1.25, r, r)
        P['green'].rect(cx - r * .08, base - r * .3, cx + r * .08, base)
    # 地面の線
    P['black'].rect(m, base, W - m, base + 5 * u)
    # 20m の線（赤の点線）と、それを超える黒い柱
    lim = base - (r * 2.6)
    x = m
    while x < W - m:
        P['red'].rect(x, lim - 2 * u, min(x + col * .25, W - m), lim + 2 * u)
        x += col * .38
    fl = ImageFont.truetype(FONT, int(18 * u))
    P['red'].text((W - m, lim - 8 * u), '20m', fl, anchor='rb')
    tx = m + col * (3.2 if portrait else 4.1)
    tw = col * .9
    top = base - (base - lim) * 2.3
    P['black'].rect(tx, top, tx + tw, base)
    for j in range(13):  # 14階の床
        yy = top + (base - top) * (j + 1) / 14
        P['black'].rect(tx + 4 * u, yy, tx + tw - 4 * u, yy + 2 * u, 0)
    # 主役は巨大な数字「14」（14階）。円は使わず、文字の大きさで見せる
    nw = (W - 2 * m) * (1.0 if portrait else .5)
    sz = 200
    while ImageFont.truetype(FONT, sz).getlength('14') < nw and sz < H * .5:
        sz += 10
    fN = ImageFont.truetype(FONT, sz)
    nb = H * (.41 if portrait else .5)  # 数字の下端（ベースライン）
    P['red'].text((m - sz * .04, nb), '14', fN, anchor='ls', stroke=sz * .035)
    fl2 = ImageFont.truetype(FONT, int(22 * u))
    P['black'].text((W - m, nb + 4 * u), '階　FLOORS', fl2, anchor='ra')
    # 格子の細線
    for i in range(7):
        P['gray'].rect(m + col * i, 0, m + col * i + .8 * u, H)
    if text:
        ft, tl = fit_title(text['title'], W * .07, W - 2 * m)
        y = H * .45
        for ln in tl:
            P['black'].text((m, y), ln, ft, stroke=W * .0014)
            y += ft.size * 1.15
        fs = ImageFont.truetype(FONT, int(W * .026))
        P['black'].text((m, base + 30 * u), text['romaji'], fs)
        P['black'].text((m + col * 3, base + 30 * u), text['years'], fs)
        P['black'].text((m, base + 30 * u + fs.size * 1.6), text['place'], fs)
        P['black'].text((m + col * 3, base + 30 * u + fs.size * 1.6), '並木の高さ／建物の高さ', fs)
    layers = [(GRAY, P['gray'].mask() * .5), (GREEN, P['green'].mask()), (RED, P['red'].mask()), (BLACK, P['black'].mask())]
    return print_inks(layers, W, H, rng, nrng, '#f5f3ee', u, misreg=1)


def starburst(p, cx, cy, r, n=8, w=2):
    for i in range(n):
        a = math.pi * i / n
        p.line([(cx - r * math.cos(a), cy - r * math.sin(a)), (cx + r * math.cos(a), cy + r * math.sin(a))], w)
    p.ellipse(cx, cy, w * 2, w * 2)


def boomerang(p, cx, cy, s, ang):
    pts = [(-1, 0), (-.2, -.35), (0, -.18), (.2, -.35), (1, 0), (0, -.05)]
    pts = rotate_pts([(cx + x * s, cy + y * s) for x, y in pts], cx, cy, ang)
    p.poly(pts)


def render_midcentury(spec, W, H, text=None, seed=0):
    """ミッドセンチュリー・モダン（1970年代の団地の広報誌風）：丸い丘、ブーメラン、星形、からし色と青緑"""
    rng = random.Random(seed + 91)
    nrng = np.random.default_rng(seed + 91)
    u = min(W, H) / 1000.0
    MUSTARD, TEAL, ORANGE, BROWN = rgb('#e0a526'), rgb('#2f7f7a'), rgb('#e0643a'), rgb('#5a3b2e')
    portrait = H > W
    P = {k: Plate(W, H) for k in ('m', 't', 'o', 'b', 'x')}
    hy = H * (.34 if portrait else .4)  # 地平を高く：丘が画面の大半を占める
    # 太陽は右上の隅で切れる（中央に円を置かない）
    sx, sy, sr = W * .94, H * .02, min(W, H) * .2
    P['m'].ellipse(sx, sy, sr, sr)
    for i in range(16):
        a = 2 * math.pi * i / 16
        P['o'].line([(sx + sr * 1.15 * math.cos(a), sy + sr * 1.15 * math.sin(a)), (sx + sr * 1.45 * math.cos(a), sy + sr * 1.45 * math.sin(a))], 3 * u)
    # 丸い丘を3段（手前の丘が奥の丘を隠す）
    hills = [Plate(W, H) for _ in range(3)]
    hcol = [TEAL, MUSTARD, ORANGE]
    for k, amp in enumerate((70, 50, 40)):
        y0 = hy + k * (H - hy) * .28
        pts = [(0, H)]
        for i in range(41):
            x = W * i / 40
            pts.append((x, y0 - amp * u * (1 + math.sin(i / 40 * math.pi * (2 + k) + k * 1.7))))
        pts.append((W, H))
        hills[k].poly(pts)
        # 丘の上に団地（板状の箱、窓の格子は抜く）
        if k < 2:
            for j in range(3 + k):
                x = W * rng.uniform(.05, .85)
                yb = y0 - amp * u * (1 + math.sin(x / W * math.pi * (2 + k) + k * 1.7)) + 6 * u
                w, h = rng.uniform(110, 170) * u, rng.uniform(55, 80) * u
                P['b'].rect(x, yb - h, x + w, yb)
                for a in range(int(w / (16 * u))):
                    for b in range(int(h / (14 * u))):
                        P['b'].rect(x + 5 * u + a * 16 * u, yb - h + 5 * u + b * 14 * u, x + 13 * u + a * 16 * u, yb - h + 11 * u + b * 14 * u, 0)
    hm = [h.mask() for h in hills]
    # ブーメランと星形
    for i in range(5):
        boomerang(P['o'] if i % 2 else P['t'], W * rng.uniform(.05, .75), hy * rng.uniform(.15, .7), rng.uniform(26, 46) * u, rng.uniform(-30, 30))
    for i in range(6):
        starburst(P['b'], W * rng.uniform(.05, .8), hy * rng.uniform(.1, .75), rng.uniform(10, 22) * u, 6, 2 * u)
    if text:
        # 題名は下の丘（オレンジ）の上に、こげ茶で下揃え
        ft, tl = fit_title(text['title'], W * .1, W * .84)
        fs = ImageFont.truetype(FONT, int(W * .034))
        y = H * .935 - ft.size * 1.15 * len(tl) - fs.size * 1.8
        for ln in tl:
            P['x'].text((W * .08, y), ln, ft, stroke=W * .0014)
            y += ft.size * 1.15
        P['x'].text((W * .08, y + 10 * u), f"{text['years']}　{text['place']}", fs, stroke=u * .5)
    bm = P['b'].mask()
    hl = [(hcol[k], hm[k] * np.prod([1 - hm[j] for j in range(k + 1, 3)], axis=0) * (1 - bm)) for k in range(3)]
    layers = [(MUSTARD, P['m'].mask())] + hl + [(TEAL, P['t'].mask()), (ORANGE, P['o'].mask()), (BROWN, bm), (BROWN, P['x'].mask())]
    return print_inks(layers, W, H, rng, nrng, '#f2e8cf', u, misreg=3)


def daikon(p, leaf, cx, cy, s, ang=0):
    """練馬大根：白い根（輪郭は p）、葉（leaf）"""
    root = [(0, 0), (.16, .1), (.14, 1.2), (.06, 1.8), (0, 1.95), (-.06, 1.8), (-.14, 1.2), (-.16, .1)]
    pts = rotate_pts([(cx + x * s, cy + y * s) for x, y in root], cx, cy, ang)
    p.line(pts + [pts[0]], 2.2 * s / 100)
    for k in range(5):
        a = -90 + (k - 2) * 22 + ang
        L = s * (.9 + .2 * (k % 2))
        bx, by = cx, cy
        tx, ty = bx + L * math.cos(math.radians(a)), by + L * math.sin(math.radians(a))
        nx, ny = -(ty - by) / L * s * .12, (tx - bx) / L * s * .12
        leaf.poly([(bx, by), (bx + (tx - bx) * .5 + nx, by + (ty - by) * .5 + ny), (tx, ty), (bx + (tx - bx) * .5 - nx, by + (ty - by) * .5 - ny)])
    for k in range(4):
        y = cy + s * (.3 + k * .35)
        w = .14 - k * .02
        p.line(rotate_pts([(cx - w * s * .6, y), (cx + w * s * .3, y + s * .03)], cx, cy, ang), 1.4 * s / 100)


def render_seed(spec, W, H, text=None, seed=0):
    """昔の種袋のラベル：飾り枠、リボンの帯、真ん中に練馬大根、奥に家の並ぶ畑"""
    rng = random.Random(seed + 101)
    nrng = np.random.default_rng(seed + 101)
    u = min(W, H) / 1000.0
    RED, GREEN, BROWN, OCHRE = rgb('#b8322a'), rgb('#3f7a3a'), rgb('#6b4a30'), rgb('#e0b04a')
    portrait = H > W
    P = {k: Plate(W, H) for k in ('r', 'g', 'b', 'o')}
    m = min(W, H) * .045
    # 飾り枠（二重線と角の飾り）
    for k, w in ((0, 5), (12, 2)):
        P['b'].d.rectangle([(m + k * u) * 2, (m + k * u) * 2, (W - m - k * u) * 2, (H - m - k * u) * 2], outline=255, width=int(w * u * 2))
    for cx, cy in ((m, m), (W - m, m), (m, H - m), (W - m, H - m)):
        P['r'].ellipse(cx, cy, 14 * u, 14 * u)
        P['r'].ellipse(cx, cy, 7 * u, 7 * u, 0)
    hy = H * (.55 if portrait else .5)
    # 空と畑（遠近のうね）
    P['o'].rect(m + 14 * u, m + 14 * u, W - m - 14 * u, hy)
    sc = Scene(W, H, seed, hy / H)
    sc.r = rng
    skyline(sc, P['b'], rng, hy, 40, 70, 40, 60, ('h',), gap=(4, 20), x0=m + 14 * u, x1=W - m - 30 * u)
    P['g'].rect(m + 14 * u, hy, W - m - 14 * u, H - m - 14 * u)
    fur = Plate(W, H)
    sc.furrows(fur, hy, rows=12, vx=W * .5)
    inner = Plate(W, H)
    inner.rect(m + 14 * u, m + 14 * u, W - m - 14 * u, H - m - 14 * u)
    furm = fur.mask() * inner.mask()
    # 大根を2本、交差させて
    s = min(W, H) * (.3 if portrait else .26)
    cy = H * (.42 if portrait else .3)
    wroot = Plate(W, H)
    daikon(P['b'], P['g'], W * .44, cy, s, -14)
    daikon(P['b'], P['g'], W * .56, cy + 10 * u, s, 14)
    for ang, x in ((-14, W * .44), (14, W * .56)):
        root = [(0, 0), (.16, .1), (.14, 1.2), (.06, 1.8), (0, 1.95), (-.06, 1.8), (-.14, 1.2), (-.16, .1)]
        wroot.poly(rotate_pts([(x + a * s, cy + b * s) for a, b in root], x, cy, ang))
    rootm = wroot.mask()
    # リボンの帯
    rb = Plate(W, H)
    ry = H * (.08 if portrait else .06)
    rh = H * .07
    rb.poly([(W * .12, ry), (W * .88, ry), (W * .84, ry + rh / 2), (W * .88, ry + rh), (W * .12, ry + rh), (W * .16, ry + rh / 2)])
    knock = rootm * .95
    if text:
        ft, tl = fit_title(text['title'], rh * .55, W * .66)
        knock = np.maximum(knock, text_mask(W, H, tl[0] if len(tl) == 1 else ''.join(tl), ft, (W * .5, ry + rh / 2), stroke=u))
        # 値札の丸
        tx, ty, tr = W * .8, H * (.68 if portrait else .7), min(W, H) * .09
        P['r'].ellipse(tx, ty, tr, tr)
        f2 = ImageFont.truetype(FONT, int(tr * .34))
        y0, y1 = text['years'].split('—')
        knock = np.maximum(knock, text_mask(W, H, y0, f2, (tx, ty - tr * .25)))
        knock = np.maximum(knock, text_mask(W, H, '→' + y1, f2, (tx, ty + tr * .25)))
        fs = ImageFont.truetype(FONT, int(W * .03))
        P['b'].text((W * .5, H - m - 40 * u), f"{text['place']}　{text['romaji']}", fs, anchor='ms')
    else:
        knock = np.maximum(knock, text_mask(W, H, 'NERIMA DAIKON', ImageFont.truetype(FONT, int(rh * .5)), (W * .5, ry + rh / 2), stroke=u))
    rm = P['r'].mask()
    layers = [(OCHRE, P['o'].mask() * .55 * (1 - rootm)), (GREEN, P['g'].mask() * (1 - rootm) * (1 - rm)), (BROWN, furm * (1 - rootm) * (1 - rm) * .85), (RED, rm), (RED, rb.mask()), (BROWN, P['b'].mask())]
    return print_inks(layers, W, H, rng, nrng, '#f1e6c8', u, knock=knock, misreg=3)


EXTRA_STYLES.update(swiss=render_swiss, midcentury=render_midcentury, seed=render_seed)
STYLE_NAMES.update(swiss='スイス・タイポグラフィ', midcentury='ミッドセンチュリー・モダン', seed='昔の種袋ラベル')


def render_deco(spec, W, H, text=None, seed=0):
    """アール・デコの旅行ポスター：正面から見た路面電車、放射する線路、立山のグラデーション、字間の広い題字"""
    rng = random.Random(seed + 111)
    nrng = np.random.default_rng(seed + 111)
    u = min(W, H) / 1000.0
    NAVY, CREAM, RED, GOLD, SKY = rgb('#1b2d4f'), rgb('#efe3c6'), rgb('#c0392b'), rgb('#d4a43a'), rgb('#6f9fc4')
    portrait = H > W
    Y = ygrid(W, H)
    hy = H * (.52 if portrait else .5)
    vx = W * .5
    # 空のグラデーション（エアブラシ）
    sky = np.clip(1 - Y / hy, 0, 1) ** .8 * .9 * (Y < hy)
    # 立山（雪の稜線、下へ向かって淡く）
    mtn = Plate(W, H)
    pts = [(0, hy)]
    for i in range(9):
        x = W * i / 8
        pts.append((x, hy - H * (.12 + .1 * abs(math.sin(i * 1.7 + 1)))))
    pts.append((W, hy))
    mtn.poly(pts)
    mtn_a = mtn.mask() * np.clip((Y - (hy - H * .22)) / (H * .22), 0, 1) * .85
    # 線路：消失点へ集まる2本＋枕木
    track = Plate(W, H)
    for sx in (-.06, .06):
        track.poly([(vx + sx * W * .1, hy), (vx + sx * W * .12, hy), (vx + sx * W * 4.2 + (8 * u if sx > 0 else -8 * u), H), (vx + sx * W * 4.2, H)])
    for k in range(12):
        t = ((k + 1) / 12) ** 2
        y = hy + (H - hy) * t
        w = W * .02 + W * .5 * t
        track.rect(vx - w, y, vx + w, y + (2 + 10 * t) * u)
    # 架線
    wires = Plate(W, H)
    for sx in (-1, 1):
        wires.line([(vx, hy - H * .05), (vx + sx * W * .9, H * .02)], 1.5 * u)
    # 路面電車（正面）
    tram = Plate(W, H)
    win = Plate(W, H)
    tw, th = W * (.46 if portrait else .3), H * (.34 if portrait else .44)
    tx, ty = vx - tw / 2, H * (.97 if portrait else .98) - th
    tram.poly([(tx, ty + th * .12), (tx + tw * .08, ty), (tx + tw * .92, ty), (tx + tw, ty + th * .12), (tx + tw, ty + th), (tx, ty + th)])
    win.poly([(tx + tw * .1, ty + th * .12), (tx + tw * .9, ty + th * .12), (tx + tw * .88, ty + th * .42), (tx + tw * .12, ty + th * .42)])
    win.ellipse(tx + tw * .2, ty + th * .72, tw * .06, tw * .06)
    win.ellipse(tx + tw * .8, ty + th * .72, tw * .06, tw * .06)
    stripe = Plate(W, H)
    stripe.rect(tx, ty + th * .5, tx + tw, ty + th * .58)
    stripe.rect(tx, ty + th * .86, tx + tw, ty + th * .9)
    tram.line([(vx - tw * .1, ty), (vx, ty - th * .2), (vx + tw * .1, ty), (vx, ty - th * .2), (vx, ty - th * .32)], 3 * u)
    # 速さの光線（金）
    rays = Plate(W, H)
    for k in range(10):
        a = math.radians(-180 + k * 20)
        rays.poly([(vx, ty + th * .3), (vx + W * 1.2 * math.cos(a - .03), ty + th * .3 + W * 1.2 * math.sin(a - .03)), (vx + W * 1.2 * math.cos(a + .03), ty + th * .3 + W * 1.2 * math.sin(a + .03))])
    rays_a = rays.mask() * (Y < hy) * .35
    knock = None
    extra = []
    if text:
        # 下に大きな字間の広いローマ字、上に題名
        name = text['romaji'].split(',')[0].strip().upper()
        f = ImageFont.truetype(FONT, int(W * .11))
        spaced = ' '.join(name)
        while f.getlength(spaced) > W * .9 and f.size > 20:
            f = ImageFont.truetype(FONT, int(f.size * .92))
        band = Plate(W, H)
        band.rect(0, H * .02, W, H * .15)
        knock = text_mask(W, H, spaced, f, (W * .5, H * .085), stroke=W * .002)
        ft, tl = fit_title(text['title'], W * .06, W * .8)
        t = Plate(W, H)
        y = H * .17
        for ln in tl:
            t.text((W * .5, y), ln, ft, anchor='mt', stroke=W * .001)
            y += ft.size * 1.2
        t.text((W * .5, y + 6 * u), text['years'], ImageFont.truetype(FONT, int(W * .03)), anchor='mt')
        extra = [(NAVY, band.mask()), (NAVY, t.mask())]
    tm = tram.mask()
    layers = [
        (SKY, sky * (1 - mtn.mask())),
        (GOLD, rays_a * (1 - mtn.mask())),
        (SKY, mtn_a),
        (NAVY, (Y >= hy) * (1 - track.mask()) * (1 - tm) * .9),
        (GOLD, track.mask() * (1 - tm)),
        (NAVY, wires.mask() * (1 - tm)),
        (RED, tm * (1 - win.mask()) * (1 - stripe.mask())),
        (GOLD, stripe.mask() * tm),
        (NAVY, win.mask() * .85),
    ] + extra
    return print_inks(layers, W, H, rng, nrng, '#efe3c6', u, knock=knock, misreg=1, rough=False)


def render_jetage(spec, W, H, text=None, seed=0):
    """ジェット時代の航空会社の広告：低く飛ぶ大きなジェット機、白い雲、ビルの頭が上へ伸びる（高さ制限の緩和）"""
    rng = random.Random(seed + 121)
    nrng = np.random.default_rng(seed + 121)
    u = min(W, H) / 1000.0
    SKY, RED, NAVY, WHITE = rgb('#4aa3d8'), rgb('#d6332c'), rgb('#1d2f52'), rgb('#ffffff')
    portrait = H > W
    Y = ygrid(W, H)
    sky = (.55 + .45 * np.clip(Y / H, 0, 1)) * .9
    # 雲（紙の色で抜く、丸の重なり）
    cloud = Plate(W, H)
    for k in range(4):
        cx, cy = W * rng.uniform(0, 1), H * (rng.uniform(.34, .58) if text else rng.uniform(.1, .55))
        for j in range(6):
            cloud.ellipse(cx + (j - 3) * 40 * u, cy - (abs(j - 3) < 2) * 18 * u, (40 + rng.uniform(0, 30)) * u, (28 + rng.uniform(0, 14)) * u)
    # ビル（下から伸びる。先端に赤い航空障害灯）
    bld = Plate(W, H)
    lights = Plate(W, H)
    x = -10
    while x < W:
        w = rng.uniform(50, 110) * u
        h = H * rng.uniform(.12, .32)
        bld.rect(x, H - h, x + w - 6 * u, H)
        for a in range(int((w - 14 * u) / (12 * u))):
            for b in range(int(h / (16 * u))):
                if rng.random() < .8:
                    bld.rect(x + 6 * u + a * 12 * u, H - h + 10 * u + b * 16 * u, x + 12 * u + a * 12 * u, H - h + 18 * u + b * 16 * u, 0)
        lights.ellipse(x + w / 2, H - h - 4 * u, 5 * u, 5 * u)
        x += w
    # ジェット機（大きく、斜めに）
    jet = Plate(W, H)
    s = min(W, H) * (.0065 if portrait else .006)
    cx, cy = W * .52, H * ((.45 if text else .36) if portrait else .34)
    sc = Scene(W, H, seed, .5)
    sc.airplane(jet, cx, cy, s, -14)
    stripe = Plate(W, H)
    a = math.radians(-14)
    stripe.line([(cx - 55 * s * math.cos(a), cy - 55 * s * math.sin(a)), (cx + 55 * s * math.cos(a), cy + 55 * s * math.sin(a))], 2.4 * s)
    # 白い飛行機雲
    trail = Plate(W, H)
    for d in (-1, 1):
        trail.line([(cx - 60 * s * math.cos(a) + d * 10 * s * math.sin(a), cy - 60 * s * math.sin(a) - d * 10 * s * math.cos(a)),
                    (-W * .2, cy + (W * .7) * math.tan(-a) + d * 30 * u)], 5 * u)
    knock = np.maximum(cloud.mask(), blur(trail.mask(), 2 * u)) * (1 - bld.mask())
    knock = np.maximum(knock, jet.mask() * (1 - stripe.mask()) * .96)
    extra = []
    if text:
        ft, tl = fit_title(text['title'], W * .09, W * .84)
        t = Plate(W, H)
        y = H * .05
        for ln in tl:
            t.text((W * .07, y), ln, ft, stroke=W * .0016)
            y += ft.size * 1.15
        sw = Plate(W, H)  # 赤いスウッシュ
        pts = [(W * .07 + i * W * .008, y + 12 * u - math.sin(i / 40 * math.pi) * 14 * u) for i in range(41)]
        sw.line(pts, 6 * u)
        t.text((W * .07, y + 36 * u), f"{text['romaji']}　{text['years']}", ImageFont.truetype(FONT, int(W * .03)))
        extra = [(NAVY, t.mask()), (RED, sw.mask())]
    layers = [(SKY, sky * (1 - bld.mask())), (NAVY, bld.mask()), (RED, lights.mask()), (NAVY, jet.mask() * .2), (RED, stripe.mask() * jet.mask())] + extra
    return print_inks(layers, W, H, rng, nrng, '#f7f4ec', u, knock=knock, misreg=2)


def render_sports(spec, W, H, text=None, seed=0):
    """昔の野球のポスター：縫い目のあるボールの太陽、ダイヤモンド、ペナント、森の針葉樹、星"""
    rng = random.Random(seed + 131)
    nrng = np.random.default_rng(seed + 131)
    u = min(W, H) / 1000.0
    NAVY, RED, GREEN, BROWN = rgb('#1c2c4c'), rgb('#c8312b'), rgb('#2f6b3a'), rgb('#b07a48')
    portrait = H > W
    P = {k: Plate(W, H) for k in ('n', 'r', 'g', 'b')}
    Y = ygrid(W, H)
    hy = H * (.6 if portrait else .62)
    # 夜空（紺）と星
    P['n'].rect(0, 0, W, hy)
    stars = Plate(W, H)
    for _ in range(20):
        x, y, r = rng.uniform(0, W), rng.uniform(0, hy * .8), rng.uniform(6, 12) * u
        stars.poly([(x + r * math.cos(math.pi / 2 + i * math.pi * 4 / 5), y - r * math.sin(math.pi / 2 + i * math.pi * 4 / 5)) for i in range(5)])
    # ボールは小さく右上へ。本塁から打ち上げた軌跡（点線）が対角線に走る
    bx, by, br = W * (.8 if portrait else .84), H * (.3 if portrait else .2), min(W, H) * .06
    ball = Plate(W, H)
    hx, hyy = W * (.2 if portrait else .3), H * .9
    cx_, cy_ = W * (.1 if portrait else .3), H * (.05 if portrait else -.1)
    trail = Plate(W, H)
    pts = [((1 - t) ** 2 * hx + 2 * (1 - t) * t * cx_ + t * t * bx, (1 - t) ** 2 * hyy + 2 * (1 - t) * t * cy_ + t * t * by) for t in np.linspace(0, 1, 90)]
    for i in range(0, 84, 4):
        trail.line(pts[i:i + 3], (2 + 6 * i / 84) * u)
    for k in (-1, 0, 1):  # ボールの後ろの勢いの線
        a0 = pts[-12]
        trail.line([(a0[0] + k * 14 * u, a0[1] + k * 10 * u), (bx - br * 1.2 + k * 10 * u, by + k * 14 * u)], 3 * u)
    ball.ellipse(bx, by, br, br)
    for sd in (-1, 1):
        pts = [(bx + sd * (br * .55 + br * .35 * math.cos(t)), by + br * .85 * math.sin(t)) for t in np.linspace(-1.2, 1.2, 30)]
        P['r'].line(pts, 3 * u)
        for t in np.linspace(-1.1, 1.1, 11):
            x, y = bx + sd * (br * .55 + br * .35 * math.cos(t)), by + br * .85 * math.sin(t)
            P['r'].line([(x - 7 * u, y - 4 * u), (x + 7 * u, y + 4 * u)], 2 * u)
    # スタンドの屋根（シルエット）
    P['n'].poly([(W * .4, hy), (W * .4, hy - H * .05), (W * .78, hy - H * .13), (W * 1.02, hy - H * .08), (W * 1.02, hy)])
    # 森（針葉樹）
    sc = Scene(W, H, seed, hy / H)
    forest = Plate(W, H)
    for i in range(26):
        x = W * i / 25
        sc.conifer(forest, x, 36 * u, rng.uniform(40, 80) * u, hy + 6 * u)
    # 芝生とダイヤモンド（内野の土）
    P['g'].rect(0, hy, W, H)
    # 内野は本塁の後ろ（左下）から斜めに見下ろす：左右非対称の四角
    dia = Plate(W, H)
    q = [(hx, hyy + 10 * u), (W * .95, H * .86), (W * .72, hy + (H - hy) * .2), (W * .04, hy + (H - hy) * .45)]
    dia.poly(q)
    inner = Plate(W, H)
    gx, gy = sum(x for x, _ in q) / 4, sum(y for _, y in q) / 4
    inner.poly([(gx + (x - gx) * .72, gy + (y - gy) * .72) for x, y in q])
    bases = Plate(W, H)
    for x, y in q:
        bases.poly([(x, y - 9 * u), (x + 12 * u, y), (x, y + 9 * u), (x - 12 * u, y)])
    tm_ = trail.mask()
    knock = np.maximum(np.maximum(ball.mask() * (1 - P['r'].mask()), stars.mask()), tm_)
    knock = np.maximum(knock, bases.mask())
    dm = dia.mask() * (1 - inner.mask())
    extra = []
    if text:
        # ペナント
        pn = Plate(W, H)
        py0 = H * .05
        pn.poly([(W * .06, py0), (W * .94, py0 + H * .055), (W * .06, py0 + H * .11)])
        pn.rect(W * .04, py0 - 10 * u, W * .06, py0 + H * .14)
        ft, tl = fit_title(text['title'], H * .036, W * .66)
        knock = np.maximum(knock, text_mask(W, H, ''.join(tl), ft, (W * .1, py0 + H * .055), anchor='lm', stroke=u))
        knock = np.maximum(knock, text_mask(W, H, f"{text['years']}　{text['romaji']}", ImageFont.truetype(FONT, int(W * .028)), (W * .5, H * .97), anchor='mm'))
        extra = [(RED, pn.mask())]
    pnm = extra[0][1] if extra else 0
    fm = forest.mask()
    layers = [(NAVY, P['n'].mask() * (1 - ball.mask()) * (1 - pnm) * (1 - fm)), (GREEN, fm), (GREEN, P['g'].mask() * (1 - dm) * (1 - P['n'].mask() * (Y < hy))), (BROWN, dm), (RED, P['r'].mask())] + extra
    return print_inks(layers, W, H, rng, nrng, '#f3ecda', u, knock=knock, misreg=2)


def flower(p, cx, cy, r, petals=5, rot0=0):
    for i in range(petals):
        a = rot0 + 2 * math.pi * i / petals
        px, py = cx + r * .55 * math.cos(a), cy + r * .55 * math.sin(a)
        p.ellipse(px, py, r * .45, r * .45)


def render_bingata(spec, W, H, text=None, seed=0):
    """紅型（沖縄の型染め）風：黄色の地、花・波・雲の文様、太い輪郭、窓の中に新しい街"""
    rng = random.Random(seed + 141)
    nrng = np.random.default_rng(seed + 141)
    u = min(W, H) / 1000.0
    YEL, RED, BLUE, GREEN, PURPLE, INK = rgb('#f2c230'), rgb('#d6402f'), rgb('#2c6fb3'), rgb('#3f9a4f'), rgb('#7a4a9a'), rgb('#2a1f1a')
    portrait = H > W
    P = {k: Plate(W, H) for k in ('r', 'b', 'g', 'p')}
    # 波（青海波）を下に
    wave = Plate(W, H)
    wy0 = H * (.78 if portrait else .76)
    rr = 34 * u
    row = 0
    y = wy0
    while y < H + rr:
        off = (row % 2) * rr
        x = -rr + off
        while x < W + rr:
            for k in range(3):
                wave.d.ellipse([(x - rr * (1 - k * .3)) * 2, (y - rr * (1 - k * .3)) * 2, (x + rr * (1 - k * .3)) * 2, (y + rr * (1 - k * .3)) * 2], outline=255, width=int(4 * u * 2))
            x += rr * 2
        y += rr * .6
        row += 1
    P['b'].rect(0, wy0 - rr, W, H)
    # 花（赤・紫）と葉（緑）、雲（青）を散らす
    for i in range(int(30 * W * H / 1.2e6)):
        cx, cy = rng.uniform(0, W), rng.uniform(0, wy0)
        r = rng.uniform(28, 60) * u
        flower(P['r'] if i % 3 else P['p'], cx, cy, r, 5, rng.uniform(0, 1))
        P['g'].ellipse(cx + r * .9, cy + r * .5, r * .5, r * .22)
    for i in range(5):
        cx, cy = rng.uniform(0, W), rng.uniform(.05, .6) * H
        for j in range(4):
            P['b'].ellipse(cx + j * 26 * u, cy - (j % 2) * 10 * u, 22 * u, 16 * u)
    # 文様は全面に。新しい街は右寄りの縦長の窓（反物の一枚を切り取ったように）
    wx0, wx1 = (W * .42, W * .9) if portrait else (W * .56, W * .9)
    wy0_, wy1 = H * .1, wy0 - rr * 1.6
    win = Plate(W, H)
    win.rect(wx0, wy0_, wx1, wy1)
    city = Plate(W, H)
    gb = wy1 - (wy1 - wy0_) * .12
    sc = Scene(W, H, seed, gb / H)
    sc.r = rng
    skyline(sc, city, rng, gb, 80, 320, 30, 50, ('b', 't'), x0=wx0, x1=wx1)
    sc.palm(city, wx0 + (wx1 - wx0) * .2, (wx1 - wx0) * .55, gb)
    sc.palm(city, wx0 + (wx1 - wx0) * .8, (wx1 - wx0) * .45, gb)
    city.rect(wx0, gb, wx1, wy1)
    wm = win.mask()
    cm = city.mask() * wm
    others = np.maximum.reduce([P['r'].mask(), P['p'].mask(), P['g'].mask(), P['b'].mask()]) * (1 - wm)
    outline = np.maximum(edges(others, 3), edges(wm, 5))
    knock = wave.mask() * (1 - wm) * (ygrid(W, H) > wy0 - rr)
    extra = []
    if text:
        # 題名は左の縦長の短冊に縦書き（長ければ2行、右の行から読む）
        title = text['title']
        avail = wy1 - wy0_ - 40 * u
        fsz = min(W * .075, avail / (len(title) * 1.06))
        cols = [title]
        if fsz < W * .052:
            best = min(range(3, len(title) - 2), key=lambda i: (title[i - 1] not in 'のがにでをとはへ、', abs(i - len(title) / 2)))
            cols = [title[:best], title[best:]]
            fsz = min(W * .075, avail / (max(len(c) for c in cols) * 1.06))
        ft = ImageFont.truetype(FONT, int(fsz))
        cw = fsz * 1.35
        bw = cw * len(cols) + 30 * u
        bx0, by0 = W * .08, wy0_
        box = Plate(W, H)
        box.rect(bx0, by0, bx0 + bw, wy1)
        t = Plate(W, H)
        for j, c in enumerate(cols):
            vtext(t, bx0 + bw - 15 * u - cw * (j + .5), by0 + 20 * u, c, ft)
        bm = box.mask()
        others *= 1 - bm
        outline = np.maximum(outline * (1 - bm), edges(bm, 5))
        knock = np.maximum(knock * (1 - bm), bm * (1 - t.mask()))
        fc = ImageFont.truetype(FONT, int(W * .024))
        cap = f"{text['place']}　{text['years']}"
        if fc.getlength(cap) > (wx1 - wx0) * .92:
            fc = ImageFont.truetype(FONT, int(fc.size * (wx1 - wx0) * .92 / fc.getlength(cap)))
        knock = np.maximum(knock, text_mask(W, H, cap, fc, ((wx0 + wx1) / 2, (gb + wy1) / 2), anchor='mm', stroke=u * .5))
        extra = [(INK, t.mask())]
    layers = [
        (YEL, (1 - wm) * (1 - others) * .95),
        (RED, P['r'].mask() * (1 - wm)),
        (PURPLE, P['p'].mask() * (1 - wm) * (1 - P['r'].mask())),
        (GREEN, P['g'].mask() * (1 - wm)),
        (BLUE, P['b'].mask() * (1 - wm)),
        (BLUE, cm * .9),
        (INK, outline),
    ] + extra
    return print_inks(layers, W, H, rng, nrng, '#f6f0e0', u, knock=knock, misreg=2)


def leaf_shape(p, cx, cy, L, wdt, ang, veins=None):
    a = math.radians(ang)
    pts = []
    for t in np.linspace(0, 1, 16):
        pts.append((t, math.sin(t * math.pi) * wdt * (1 - .3 * t)))
    for t in np.linspace(1, 0, 16):
        pts.append((t, -math.sin(t * math.pi) * wdt * (1 - .3 * t)))
    P2 = [(cx + L * x * math.cos(a) - L * y * math.sin(a), cy + L * x * math.sin(a) + L * y * math.cos(a)) for x, y in pts]
    p.poly(P2)
    if veins is not None:
        tip = (cx + L * math.cos(a), cy + L * math.sin(a))
        veins.line([(cx, cy), tip], 1.2 * L / 100)
        for t in np.linspace(.2, .8, 5):
            bx, by = cx + L * t * math.cos(a), cy + L * t * math.sin(a)
            for sd in (-1, 1):
                va = a + sd * .7
                veins.line([(bx, by), (bx + L * .18 * math.cos(va), by + L * .18 * math.sin(va))], .8 * L / 100)


def render_botanical(spec, W, H, text=None, seed=0):
    """植物図鑑の図版：大きな枝と葉の線画＋淡い水彩、小さな街の遠景、図版番号のキャプション"""
    rng = random.Random(seed + 151)
    nrng = np.random.default_rng(seed + 151)
    u = min(W, H) / 1000.0
    GREEN, DEEP, INK, OCHRE = rgb('#7fae6a'), rgb('#3f6b45'), rgb('#3a3a32'), rgb('#d9b76a')
    portrait = H > W
    wash = Plate(W, H)
    deep = Plate(W, H)
    veins = Plate(W, H)
    # 枝（左下から右上へ弧）と葉
    stem = Plate(W, H)
    pts = [(W * (.05 + .8 * t), H * (.95 - .75 * t) - math.sin(t * math.pi) * H * .12) for t in np.linspace(0, 1, 40)]
    stem.line(pts, 5 * u)
    for i, (x, y) in enumerate(pts[3:-1:3]):
        for sd in (-1, 1):
            L = min(W, H) * rng.uniform(.13, .2)
            ang = -60 + sd * 55 + rng.uniform(-15, 15)
            leaf_shape(wash if (i + (sd > 0)) % 3 else deep, x, y, L, .32, ang, veins)
    # 葉の輪郭（墨の細線）
    leaves = np.maximum(wash.mask(), deep.mask())
    outline = edges(leaves, 3)
    # 小さな遠景の街（右下）
    city = Plate(W, H)
    sc = Scene(W, H, seed, .9)
    sc.r = rng
    skyline(sc, city, rng, H * (.9 if portrait else .88), 40, 160, 20, 40, ('b', 't'), x0=W * .5, x1=W * .95)
    for k in range(9):
        sc.tree(city, W * (.52 + k * .05), rng.uniform(10, 18) * u, H * (.9 if portrait else .88))
    cm = city.mask() * (1 - leaves)
    # 水彩のにじみ：塗りを少しぼかし、むらを付ける
    wm = blur(wash.mask(), 3 * u) * (.6 + .4 * noise(W, H, 30 * u, nrng))
    dm = blur(deep.mask(), 3 * u) * (.6 + .4 * noise(W, H, 30 * u, nrng))
    t = Plate(W, H)
    if text:
        fs = ImageFont.truetype(FONT, int(W * .028))
        num = sum(map(ord, spec['romaji'])) % 40 + 1
        t.text((W * .06, H * .05), f"PLATE {num}.", fs)
        ft, tl = fit_title(text['title'], W * .07, W * .86)
        y = H * .08
        for ln in tl:
            t.text((W * .06, y), ln, ft, stroke=W * .0008)
            y += ft.size * 1.2
        t.text((W * .06, y + 4 * u), f"{text['romaji']}　{text['years']}", fs)
        t.rect(W * .06, H * .955, W * .94, H * .956 + 1.5 * u)
        t.text((W * .06, H * .975), text['place'], ImageFont.truetype(FONT, int(W * .022)), anchor='lm')
    layers = [(GREEN, wm * .8), (DEEP, dm * .8), (OCHRE, cm * .7), (INK, outline * .85), (INK, veins.mask() * leaves * .55), (INK, stem.mask() * .8), (INK, t.mask())]
    return print_inks(layers, W, H, rng, nrng, '#f4eedd', u, misreg=1, rough=False)


EXTRA_STYLES.update(deco=render_deco, jetage=render_jetage, sports=render_sports, bingata=render_bingata, botanical=render_botanical)
STYLE_NAMES.update(deco='アール・デコの旅行ポスター', jetage='ジェット時代の航空広告', sports='昔の野球ポスター', bingata='紅型（びんがた）風', botanical='植物図鑑の図版')


def render_style(style, spec, W, H, text=None, seed=0):
    if style == 'kosei':
        return render_kosei(spec, W, H, text, seed)
    if style == 'mokuhan':
        return render_mokuhan(spec, W, H, text, seed)
    if style in EXTRA_STYLES:
        return EXTRA_STYLES[style](spec, W, H, text, seed)
    return render(spec, W, H, text, seed)


# 話ごとの版の色 [空, 太陽, 中景, 近景]・ローマ字表記・太陽の位置
SPECS = {
    'kunitachi': dict(scene='kunitachi', inks=['sunflower', 'orange', 'green', 'lagoon'], romaji='KUNITACHI, TOKYO', sun=(.5, .34), horizon=.6),
    'nerima': dict(scene='nerima', inks=['yellow', 'orange', 'teal', 'green'], romaji='NERIMA, TOKYO', sun=(.78, .3)),
    'tama': dict(scene='tama', inks=['aqua', 'pink', 'teal', 'federal'], romaji='TAMA NEW TOWN', sun=(.3, .3)),
    'kosugi': dict(kosei=dict(layout='rays'), scene='kosugi', inks=['pink', 'yellow', 'purple', 'navy'], romaji='MUSASHI-KOSUGI, KAWASAKI', sun=(.66, .28)),
    'shimokita': dict(scene='shimokita', inks=['sunflower', 'red', 'blue', 'black'], romaji='SHIMOKITAZAWA, TOKYO', sun=(.3, .26)),
    'toyama': dict(moku=dict(sky='#1f3f66', mtn='#5b7d96', accent='#c23b2c', ground='#6d7a52'), scene='toyama', inks=['aqua', 'red', 'federal', 'black'], romaji='TOYAMA CITY', sun=(.75, .24), stripes=False),
    'ota': dict(scene='ota', inks=['orange', 'yellow', 'brown', 'black'], romaji='OTA, TOKYO', sun=(.7, .32)),
    'toyosu': dict(kosei=dict(layout='wedge'), scene='toyosu', inks=['aqua', 'orange', 'blue', 'navy'], romaji='TOYOSU, TOKYO', sun=(.25, .3)),
    'logistics': dict(scene='logistics', inks=['lightgray', 'orange', 'federal', 'black'], romaji='KEN-O EXPRESSWAY', sun=(.16, .3), skymax=.5),
    'kyoto': dict(moku=dict(sky='#2a3d63', mtn='#6a7f6a', accent='#cf4a2c', mist='#efc2b0', ground='#8a7a5a'), scene='kyoto', inks=['pink', 'red', 'burgundy', 'black'], romaji='KYOTO', sun=(.35, .3)),
    'yubari': dict(scene='yubari', inks=['aqua', 'red', 'federal', 'navy'], romaji='YUBARI, HOKKAIDO', sun=(.24, .26), paper='#f2f0ea', stripes=False),
    'kitahiroshima': dict(scene='kitahiroshima', inks=['mint', 'sunflower', 'teal', 'lagoon'], romaji='KITAHIROSHIMA, HOKKAIDO', sun=(.25, .26)),
    'nagoya': dict(scene='nagoya', inks=['yellow', 'red', 'blue', 'federal'], romaji='NAGOYA', sun=(.24, .3)),
    'umekita': dict(scene='umekita', inks=['mint', 'orange', 'green', 'lagoon'], romaji='UMEKITA, OSAKA', sun=(.76, .26)),
    'tenjin': dict(scene='tenjin', inks=['aqua', 'red', 'blue', 'navy'], romaji='TENJIN, FUKUOKA', sun=(.78, .3)),
    'kikuyo': dict(scene='kikuyo', inks=['yellow', 'orange', 'purple', 'green'], romaji='KIKUYO, KUMAMOTO', sun=(.2, .28)),
    'naha': dict(scene='naha', inks=['aqua', 'sunflower', 'teal', 'navy'], romaji='NAHA, OKINAWA', sun=(.5, .28)),
}


def load_scenarios():
    js = ("global.ZONES={};eval(require('fs').readFileSync(process.argv[1],'utf8')+';global.S=SCENARIOS');"
          "console.log(JSON.stringify(S.map(s=>({id:s.id,title:s.title,place:s.place,y0:s.birthYear,"
          "y1:Math.max(...s.chapters.map(c=>c.year))}))))")
    outp = subprocess.check_output(['node', '-e', js, os.path.join(ROOT, 'js', 'scenarios.js')])
    return json.loads(outp)


# 都市のイメージから連想した作風（既定）
CITY_STYLE = {
    'kunitachi': 'swiss',        # 学園都市の秩序と、並木を超える14階
    'nerima': 'seed',            # 練馬大根の畑
    'tama': 'midcentury',        # 1970年代のニュータウン
    'kosugi': 'kosei',           # 工場の町の大開発
    'shimokita': 'punk',         # ライブハウスと小劇場
    'toyama': 'deco',            # 路面電車と立山の旅行ポスター
    'ota': 'blueprint',          # 町工場の図面
    'toyosu': 'kosei',           # 造船所
    'logistics': 'isotype',      # 物流を数で見せる
    'kyoto': 'mokuhan',          # 古都
    'yubari': 'noir',            # 映画祭の街・閉山の夜
    'kitahiroshima': 'sports',   # ボールパーク
    'nagoya': 'retro',           # リニア＝昭和の未来
    'umekita': 'botanical',      # 貨物駅の跡の大きな公園
    'tenjin': 'jetage',          # 空港のそばの高さ制限
    'kikuyo': 'circuit',         # 半導体工場
    'naha': 'bingata',           # 沖縄の型染め
}
# どの街でも選べる作風
COMMON_STYLES = ['noir', 'kosei', 'screen']
EXTRA_HAS = {'toyama': ['mokuhan']}


def styles_for(cid):
    d = CITY_STYLE.get(cid, 'screen')
    st = [d] + [x for x in COMMON_STYLES + EXTRA_HAS.get(cid, []) if x != d]
    return d, st


def write_manifest(ids):
    """js/posters.js：街ごとの既定の画風と、用意した画風の一覧（sim.js が読む）"""
    cities = {}
    for cid in ids:
        d, st = styles_for(cid)
        cities[cid] = {'def': d, 'has': st}
    js = ('// 自動生成（tools/posters/make_posters.py）。画像は img/sim/{bg,poster,thumb,poster-s}/<id>.<画風>.webp\n'
          "'use strict';\n"
          f"const SIM_ART = {json.dumps({'names': STYLE_NAMES, 'cities': cities}, ensure_ascii=False, indent=1)};\n")
    with open(os.path.join(ROOT, 'js', 'posters.js'), 'w', encoding='utf-8') as fp:
        fp.write(js)


def main():
    global FONT
    FONT = find_font()
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    want = [a[8:] for a in sys.argv[1:] if a.startswith('--style=')]
    out = os.path.abspath(args[0]) if args else os.path.join(ROOT, 'img', 'sim')
    only = set(args[1:])
    for d in ('bg', 'poster', 'thumb', 'poster-s'):
        os.makedirs(os.path.join(out, d), exist_ok=True)
    scen = load_scenarios()
    for s in scen:
        if only and s['id'] not in only:
            continue
        spec = SPECS.get(s['id'])
        if not spec:
            print('skip (no spec):', s['id'])
            continue
        seed = zlib.crc32(s['id'].encode())
        txt = dict(title=s['title'], years=f"{s['y0']}—{s['y1']}", place=s['place'], romaji=spec['romaji'])
        for st in styles_for(s['id'])[1]:
            if want and st not in want:
                continue
            name = f"{s['id']}.{st}.webp"
            bg = render_style(st, spec, 1280, 800, seed=seed)
            bg.save(os.path.join(out, 'bg', name), 'WEBP', quality=62, method=6)
            # 一覧カード用の小さな版（一覧で17枚読むので軽く）
            bg.resize((560, 350), Image.LANCZOS).save(os.path.join(out, 'thumb', name), 'WEBP', quality=70, method=6)
            pspec = spec if st != 'screen' else dict(spec, horizon=max(.7, spec.get('horizon', .7) + .06), sun=(spec.get('sun', (.6, .3))[0], .5), sunr=.2)
            po = render_style(st, pspec, 760, 1064, text=txt, seed=seed + 1)
            po.save(os.path.join(out, 'poster', name), 'WEBP', quality=68, method=6)
            po.resize((320, 448), Image.LANCZOS).save(os.path.join(out, 'poster-s', name), 'WEBP', quality=72, method=6)
            print('ok', name)
    if out == os.path.join(ROOT, 'img', 'sim'):
        write_manifest([s['id'] for s in scen if s['id'] in SPECS])


if __name__ == '__main__':
    main()
