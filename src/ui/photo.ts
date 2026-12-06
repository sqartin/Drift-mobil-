// Photo mode: the game is paused, the HUD hidden; drag to orbit the camera, then save / share a PNG.
// On the phone (Capacitor) the image is written to the cache and handed to the Android share sheet
// (save to gallery, send to a friend...); in a browser it uses the Web Share API or a download.
import { Capacitor } from '@capacitor/core';
import { Share } from '@capacitor/share';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { t } from '../i18n';

export class PhotoMode {
  active = false;
  private el: HTMLElement;
  private want: ((b: string) => void) | null = null;
  constructor(root: HTMLElement, private canvas: HTMLCanvasElement, private onExit: () => void) {
    this.el = document.createElement('div');
    this.el.className = 'photobar';
    this.el.innerHTML = `<span class="hint">${t('Drag to move the camera')}</span><button class="btn red sm" data-p="shot">${t('Save / Share')}</button><button class="btn ghost sm" data-p="exit">${t('Back')}</button><div class="flash"></div>`;
    root.appendChild(this.el);
    this.el.querySelector('[data-p=exit]')!.addEventListener('click', () => { this.stop(); this.onExit(); });
    this.el.querySelector('[data-p=shot]')!.addEventListener('click', () => this.shoot());
  }
  start() { this.active = true; this.el.classList.add('on'); }
  stop() { this.active = false; this.el.classList.remove('on'); this.want = null; }
  /** the drawing buffer is only valid right after the frame is rendered: read it then */
  afterRender() {
    if (!this.want) return;
    const cb = this.want; this.want = null;
    try { cb(this.canvas.toDataURL('image/png')); } catch (e) { console.warn(e); }
  }
  private shoot() {
    const fl = this.el.querySelector('.flash') as HTMLElement;
    this.want = async (url) => {
      fl.classList.remove('go'); void fl.offsetWidth; fl.classList.add('go');
      const name = `kaze-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.png`;
      try {
        if (Capacitor.isNativePlatform()) {
          // the previous photo's temporary file goes first (they used to pile up in the app's cache, several MB each)
          try { const old = localStorage.getItem('kaze-last-photo'); if (old) await Filesystem.deleteFile({ path: old, directory: Directory.Cache }); } catch { /* already gone */ }
          const r = await Filesystem.writeFile({ path: name, data: url.split(',')[1], directory: Directory.Cache });
          try { localStorage.setItem('kaze-last-photo', name); } catch { /* ignore */ }
          await Share.share({ title: 'KAZE drift', files: [r.uri] });
          return;
        }
        const blob = await (await fetch(url)).blob();
        const file = new File([blob], name, { type: 'image/png' });
        if ((navigator as any).canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: 'KAZE drift' }); return; }
        const a = document.createElement('a'); a.href = url; a.download = name; a.click();
      } catch (e) { console.warn('photo share', e); }
    };
  }
}
