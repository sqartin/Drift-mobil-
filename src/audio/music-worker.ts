// The menu theme is rendered here, off the main thread: on a phone it takes around a second, and the menu
// must not stand still for it.
import { renderTheme } from './music';

self.onmessage = () => {
  const { left, right } = renderTheme();
  (self as unknown as Worker).postMessage({ left, right }, [left.buffer, right.buffer]);
};
