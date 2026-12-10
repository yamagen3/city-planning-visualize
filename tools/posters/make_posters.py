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
        if q < 9 or (lines and size < 60):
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

STYLE_NAMES = {'screen': 'シルクスクリーン', 'kosei': '構成主義（ソ連ポスター風）', 'mokuhan': '木版（浮世絵風）'}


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


def render_style(style, spec, W, H, text=None, seed=0):
    if style == 'kosei':
        return render_kosei(spec, W, H, text, seed)
    if style == 'mokuhan':
        return render_mokuhan(spec, W, H, text, seed)
    return render(spec, W, H, text, seed)


# 話ごとの版の色 [空, 太陽, 中景, 近景]・ローマ字表記・太陽の位置
SPECS = {
    'kunitachi': dict(scene='kunitachi', inks=['sunflower', 'orange', 'green', 'lagoon'], romaji='KUNITACHI, TOKYO', sun=(.5, .34), horizon=.6),
    'nerima': dict(scene='nerima', inks=['yellow', 'orange', 'teal', 'green'], romaji='NERIMA, TOKYO', sun=(.78, .3)),
    'tama': dict(scene='tama', inks=['aqua', 'pink', 'teal', 'federal'], romaji='TAMA NEW TOWN', sun=(.3, .3)),
    'kosugi': dict(scene='kosugi', inks=['pink', 'yellow', 'purple', 'navy'], romaji='MUSASHI-KOSUGI, KAWASAKI', sun=(.66, .28)),
    'shimokita': dict(scene='shimokita', inks=['sunflower', 'red', 'blue', 'black'], romaji='SHIMOKITAZAWA, TOKYO', sun=(.3, .26)),
    'toyama': dict(moku=dict(sky='#1f3f66', mtn='#5b7d96', accent='#c23b2c', ground='#6d7a52'), scene='toyama', inks=['aqua', 'red', 'federal', 'black'], romaji='TOYAMA CITY', sun=(.75, .24), stripes=False),
    'ota': dict(scene='ota', inks=['orange', 'yellow', 'brown', 'black'], romaji='OTA, TOKYO', sun=(.7, .32)),
    'toyosu': dict(scene='toyosu', inks=['aqua', 'orange', 'blue', 'navy'], romaji='TOYOSU, TOKYO', sun=(.25, .3)),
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


# 都市のイメージに合わせた画風（既定）。工業や大開発の街は構成主義、古都と立山の街は木版、ほかはシルクスクリーン
CITY_STYLE = {
    'kosugi': 'kosei', 'ota': 'kosei', 'yubari': 'kosei', 'toyosu': 'kosei', 'kikuyo': 'kosei', 'logistics': 'kosei', 'nagoya': 'kosei',
    'kyoto': 'mokuhan', 'toyama': 'mokuhan',
}
# どの街でも選べる画風（＋木版は合う街だけ）
COMMON_STYLES = ['screen', 'kosei']


def styles_for(cid):
    st = list(COMMON_STYLES)
    if CITY_STYLE.get(cid) == 'mokuhan':
        st.append('mokuhan')
    return CITY_STYLE.get(cid, 'screen'), st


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
            bg = render_style(st, spec, 1440, 900, seed=seed)
            bg.save(os.path.join(out, 'bg', name), 'WEBP', quality=68, method=6)
            # 一覧カード用の小さな版（一覧で17枚読むので軽く）
            bg.resize((560, 350), Image.LANCZOS).save(os.path.join(out, 'thumb', name), 'WEBP', quality=70, method=6)
            pspec = spec if st != 'screen' else dict(spec, horizon=max(.7, spec.get('horizon', .7) + .06), sun=(spec.get('sun', (.6, .3))[0], .5), sunr=.2)
            po = render_style(st, pspec, 800, 1120, text=txt, seed=seed + 1)
            po.save(os.path.join(out, 'poster', name), 'WEBP', quality=72, method=6)
            po.resize((320, 448), Image.LANCZOS).save(os.path.join(out, 'poster-s', name), 'WEBP', quality=72, method=6)
            print('ok', name)
    if out == os.path.join(ROOT, 'img', 'sim'):
        write_manifest([s['id'] for s in scen if s['id'] in SPECS])


if __name__ == '__main__':
    main()
