type Movable = HTMLElement & { moveBefore?: (node: Node, child: Node | null) => void };

const leaving: Element[] = [];
let aside: Movable | null = null;
let sweeping = false;

function sweep() {
  if (sweeping) return;
  sweeping = true;
  requestIdleCallback(
    (deadline) => {
      sweeping = false;
      do leaving.shift()?.remove();
      while (leaving.length && deadline.timeRemaining() > 4);
      if (leaving.length) sweep();
    },
    { timeout: 1000 },
  );
}

function setAside(node: Element) {
  if (!aside?.isConnected) {
    aside = document.createElement("div");
    aside.hidden = true;
    document.body.append(aside);
  }
  aside.moveBefore!(node, null);
  leaving.push(node);
  sweep();
}

export function keepFrames(el: HTMLElement | null) {
  const grid = el as Movable | null;
  const moveBefore = grid?.moveBefore;
  if (!grid || typeof moveBefore !== "function") return;
  const insertBefore = grid.insertBefore;
  const appendChild = grid.appendChild;
  const removeChild = grid.removeChild;
  grid.insertBefore = function <T extends Node>(this: Movable, node: T, child: Node | null): T {
    if (node.parentNode !== this) return insertBefore.call(this, node, child) as T;
    moveBefore.call(this, node, child);
    return node;
  };
  grid.appendChild = function <T extends Node>(this: Movable, node: T): T {
    if (node.parentNode !== this) return appendChild.call(this, node) as T;
    moveBefore.call(this, node, null);
    return node;
  };
  grid.removeChild = function <T extends Node>(this: Movable, node: T): T {
    if (node.parentNode !== this || !(node instanceof Element) || !node.querySelector("iframe"))
      return removeChild.call(this, node) as T;
    setAside(node);
    return node;
  };
}
