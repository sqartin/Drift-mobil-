#!/usr/bin/env python3
"""Cuts a vertical promo video from the captured clips (tools/reel-capture.cjs), the text cards
(tools/reel-cards.cjs) and one of the game's own tracks, every cut on the beat; the reels (music, scenes,
text) are described in tools/reels.json:
    python3 tools/reel-edit.py <reel> <lang tr|en>
Output: release/reel/KAZE-Drift-reel-<reel>-<lang>.mp4 (1080x1920, 30 fps, H.264 + AAC)."""
import json, os, subprocess, sys

REEL = sys.argv[1] if len(sys.argv) > 1 else 'main'
LANG = sys.argv[2] if len(sys.argv) > 2 else 'tr'
CFG = json.load(open(os.path.join(os.path.dirname(__file__), 'reels.json')))[REEL]
ROOT = 'release/reel'
RAW, CARDS = f'{ROOT}/raw', f'{ROOT}/cards-{REEL}-{LANG}'
FPS, BPM = 30, CFG['bpm']
BAR = 4 * 60 / BPM
MUSIC_FROM = CFG['fromBar'] * BAR        # a bar or two before a drop: the drop lands on the first cut
# (clip, bars, caption card or None, in-point: 'start' | 'drift' (most sideways window) | 'cont' | frame number)
PLAN = CFG['segments']

def frames(clip):
    d = f'{RAW}/{clip}'
    return sorted(f for f in os.listdir(d) if f.endswith('.jpg'))

def pick(clip, n, how, used):
    """first frame of the n-frame window: the start, or where the car is most sideways (avoiding the
    window already used from the same clip)"""
    total = len(frames(clip))
    if isinstance(how, int):
        return how
    if how == 'cont':  # carry on where the last segment of this clip stopped (one take under several captions)
        return ends.get(clip, 0)
    if how == 'start' or not os.path.exists(f'{RAW}/{clip}/log.json'):
        return 0
    log = json.load(open(f'{RAW}/{clip}/log.json'))
    slip = [min(abs(x.get('slip', 0)), 60) if x.get('kmh', 0) > 25 else 0 for x in log]
    best, bi = -1, 0
    for s in range(0, max(1, total - n)):
        if any(abs(s - u) < n for u in used.get(clip, [])):
            continue
        v = sum(slip[s:s + n]) / n
        if v > best:
            best, bi = v, s
    return bi

def run(cmd):
    subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)

os.makedirs(f'{ROOT}/seg', exist_ok=True)
segs, t, used, ends = [], 0.0, {}, {}
for k, (clip, bars, card, how) in enumerate(PLAN):
    a, b = round(t * FPS), round((t + bars * BAR) * FPS)
    n = b - a
    t += bars * BAR
    out = f'{ROOT}/seg/{REEL}-{LANG}-{k:02d}.mp4'
    vf_card = f"[1]format=rgba,fade=in:st=0:d=0.18:alpha=1[c];[v][c]overlay=0:0[w]"
    if clip == 'end':
        run(['ffmpeg', '-y', '-loop', '1', '-framerate', str(FPS), '-i', f'{CARDS}/end.png', '-frames:v', str(n),
             '-vf', 'format=yuv420p', '-c:v', 'libx264', '-crf', '16', '-preset', 'medium', '-r', str(FPS), out])
    else:
        s = pick(clip, n, how, used)
        used.setdefault(clip, []).append(s)
        ends[clip] = s + n
        inputs = ['-framerate', str(FPS), '-start_number', str(s), '-i', f'{RAW}/{clip}/f%04d.jpg']
        w, h = map(int, subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', f'{RAW}/{clip}/f0000.jpg'], capture_output=True, text=True).stdout.strip().split(','))
        if abs(w / h - 9 / 16) > 0.02:  # landscape menus, square cockpit: framed in the middle, a blurred copy behind
            fw = 1080 if w <= h * 1.2 else 1020
            border = '' if fw == 1080 else ',pad=iw+6:ih+6:3:3:color=0x3a3b3e'
            cu = CFG.get('closeup') if fw == 1020 else None
            if cu:  # a menu screen plus a close-up cut out of it (source pixels x, y, w, h) underneath: fills the frame
                fc = (f"[0]trim=end_frame={n},split=3[a][b][c];[a]scale=-2:1920,crop=1080:1920,gblur=sigma=40,eq=brightness=-0.3[bg];"
                      f"[b]scale={fw}:-2{border}[fg];[c]crop={cu[2]}:{cu[3]}:{cu[0]}:{cu[1]},scale={fw}:-2{border}[cu];"
                      f"[bg][fg]overlay=(W-w)/2:700[m];[m][cu]overlay=(W-w)/2:1300,setsar=1[v];")
            else:
                fc = (f"[0]trim=end_frame={n},split[a][b];[a]scale=-2:1920,crop=1080:1920,gblur=sigma=40,eq=brightness=-0.18[bg];"
                      f"[b]scale={fw}:-2{border}[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2+60,setsar=1[v];")
        else:
            fc = f"[0]scale=1080:1920,setsar=1,trim=end_frame={n}[v];"
        if card:
            inputs += ['-loop', '1', '-framerate', str(FPS), '-i', f'{CARDS}/{card}.png']
            fc += vf_card + ';'
        else:
            fc += '[v]null[w];'
        inputs += ['-loop', '1', '-framerate', str(FPS), '-i', f'{CARDS}/logo.png']
        li = 2 if card else 1
        fc += f"[w][{li}]overlay=0:0:shortest=1"
        if k == CFG.get('flash', 1):  # the drop: a short white flash on the cut
            fc += ",fade=in:st=0:d=0.2:color=white"
        fc += ',format=yuv420p'
        run(['ffmpeg', '-y', *inputs, '-filter_complex', fc, '-frames:v', str(n),
             '-c:v', 'libx264', '-crf', '16', '-preset', 'medium', '-r', str(FPS), out])
        print(f'{k:2d} {clip:7s} from frame {s:3d}  {n} frames')
    segs.append(out)

total = t
with open(f'{ROOT}/seg/{REEL}-{LANG}.txt', 'w') as f:
    f.write(''.join(f"file '{os.path.basename(s)}'\n" for s in segs))
final = f'{ROOT}/KAZE-Drift-reel-{REEL}-{LANG}.mp4'
run(['ffmpeg', '-y', '-f', 'concat', '-safe', '0', '-i', f'{ROOT}/seg/{REEL}-{LANG}.txt',
     '-ss', f'{MUSIC_FROM:.4f}', '-t', f'{total:.4f}', '-i', f"{ROOT}/{CFG['music']}.wav",
     '-map', '0:v', '-map', '1:a', '-c:v', 'libx264', '-crf', '21', '-preset', 'slow', '-profile:v', 'high',
     '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
     '-af', f'aresample=48000,loudnorm=I=-14:TP=-1.5:LRA=9,alimiter=limit=0.84:level=false,afade=out:st={total - 1.6:.3f}:d=1.6',
     '-c:a', 'aac', '-b:a', '192k', '-shortest', final])
print(final, f'{total:.2f}s')
