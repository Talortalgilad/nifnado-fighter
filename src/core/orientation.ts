import type Phaser from 'phaser';

/**
 * Portrait fallback. On a phone held upright (or with rotation lock on) we show a
 * "rotate" message with a "play anyway" button. Playing anyway rotates the game 90° with CSS
 * so it runs landscape inside the portrait screen. Phaser measures its parent and maps
 * pointers with getBoundingClientRect, which a CSS rotation breaks, so both are overridden here.
 */
export function setupOrientation(game: Phaser.Game): void {
  const overlay = document.getElementById('rotate') as HTMLElement;
  const playAnyway = document.getElementById('play-anyway') as HTMLButtonElement;
  const host = document.getElementById('game') as HTMLElement;
  const touchDevice = matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
  let forced = sessionStorage.getItem('nifnado.forceLandscape') === '1';
  let rotated = false;

  const apply = () => {
    const portrait = window.innerHeight > window.innerWidth;
    overlay.style.display = touchDevice && portrait && !forced ? 'flex' : 'none';
    rotated = portrait && forced;
    document.body.classList.toggle('rotated', rotated);
    host.style.width = rotated ? `${window.innerHeight}px` : '';
    host.style.height = rotated ? `${window.innerWidth}px` : '';
    // let layout settle, then re-fit the canvas (the first pass reads the new parent size,
    // the second lays the canvas out with it)
    requestAnimationFrame(() => {
      game.scale.refresh();
      requestAnimationFrame(() => game.scale.refresh());
    });
    setTimeout(() => game.scale.refresh(), 250);
  };

  playAnyway.addEventListener('click', () => {
    forced = true;
    sessionStorage.setItem('nifnado.forceLandscape', '1');
    apply();
  });
  window.addEventListener('resize', apply);
  window.addEventListener('orientationchange', () => setTimeout(apply, 150));

  // parent size: use layout size (ignores CSS transforms) while rotated
  const scale = game.scale as Phaser.Scale.ScaleManager & { getParentBounds: () => boolean; parentSize: Phaser.Structs.Size };
  const origBounds = scale.getParentBounds.bind(scale);
  scale.getParentBounds = () => {
    if (!rotated) return origBounds();
    const w = host.offsetWidth;
    const h = host.offsetHeight;
    if (scale.parentSize.width !== w || scale.parentSize.height !== h) {
      scale.parentSize.setSize(w, h);
      return true;
    }
    return false;
  };

  // centering: Phaser measures the canvas with getBoundingClientRect (swapped under rotation)
  const sc = scale as typeof scale & { updateCenter: () => void };
  const origCenter = sc.updateCenter.bind(sc);
  sc.updateCenter = () => {
    if (!rotated) return origCenter();
    const c = game.canvas;
    c.style.marginLeft = `${Math.floor((host.offsetWidth - c.offsetWidth) / 2)}px`;
    c.style.marginTop = `${Math.floor((host.offsetHeight - c.offsetHeight) / 2)}px`;
  };

  // pointers: undo the 90° rotation, then map into canvas pixels
  const input = game.input as Phaser.Input.InputManager & {
    transformPointer: (p: Phaser.Input.Pointer, x: number, y: number, wasMove: boolean) => void;
  };
  const origTransform = input.transformPointer.bind(input);
  input.transformPointer = (pointer, pageX, pageY, wasMove) => {
    if (!rotated) return origTransform(pointer, pageX, pageY, wasMove);
    const canvas = game.canvas;
    // #game is rotated 90° clockwise around its top-left corner and shifted up by its height
    const lx = pageY - window.scrollY;
    const ly = host.offsetHeight - (pageX - window.scrollX);
    const x = (lx - canvas.offsetLeft) * (game.scale.width / canvas.offsetWidth);
    const y = (ly - canvas.offsetTop) * (game.scale.height / canvas.offsetHeight);
    pointer.prevPosition.x = pointer.position.x;
    pointer.prevPosition.y = pointer.position.y;
    pointer.position.x = x;
    pointer.position.y = y;
  };

  apply();
}
