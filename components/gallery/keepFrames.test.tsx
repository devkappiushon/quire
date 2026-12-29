import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keepFrames } from "@/components/gallery/keepFrames";

type Movable = Element & { moveBefore?: (node: Node, child: Node | null) => void };

const moved: Node[] = [];
const idle: IdleRequestCallback[] = [];
const deadline = { didTimeout: false, timeRemaining: () => 0 } as IdleDeadline;

beforeEach(() => {
  Object.defineProperty(Element.prototype, "moveBefore", {
    configurable: true,
    value(this: Element, node: Node, child: Node | null) {
      moved.push(node);
      Node.prototype.insertBefore.call(this, node, child);
    },
  });
  vi.stubGlobal("requestIdleCallback", (run: IdleRequestCallback) => idle.push(run));
});

afterEach(() => {
  delete (Element.prototype as Movable).moveBefore;
  vi.unstubAllGlobals();
  moved.length = 0;
  idle.length = 0;
  document.body.innerHTML = "";
});

function grid(...ids: string[]) {
  const el = document.createElement("div");
  for (const id of ids) el.append(Object.assign(document.createElement("article"), { id }));
  document.body.append(el);
  keepFrames(el);
  return el;
}

const order = (el: Element) => [...el.children].map((x) => x.id);

describe("keepFrames", () => {
  it("moves a card that is already in the grid instead of inserting it again", () => {
    const g = grid("a", "b", "c");
    const c = g.querySelector("#c")!;
    g.insertBefore(c, g.firstChild);
    expect(order(g)).toEqual(["c", "a", "b"]);
    g.appendChild(c);
    expect(order(g)).toEqual(["a", "b", "c"]);
    expect(moved).toEqual([c, c]);
  });

  it("inserts a new card the usual way", () => {
    const g = grid("a");
    const d = Object.assign(document.createElement("article"), { id: "d" });
    g.insertBefore(d, g.firstChild);
    expect(order(g)).toEqual(["d", "a"]);
    expect(moved).toEqual([]);
  });

  it("sets a removed card with a live frame aside and drops it once the page is idle", () => {
    const g = grid("a", "b");
    const a = g.querySelector("#a")!;
    a.append(document.createElement("iframe"));
    g.removeChild(a);
    expect(order(g)).toEqual(["b"]);
    expect(a.isConnected).toBe(true);
    expect((a.parentElement as HTMLElement).hidden).toBe(true);
    expect(idle).toHaveLength(1);
    idle.shift()!(deadline);
    expect(a.isConnected).toBe(false);
  });

  it("removes a card without a frame at once", () => {
    const g = grid("a");
    const a = g.querySelector("#a")!;
    g.removeChild(a);
    expect(a.isConnected).toBe(false);
    expect(idle).toEqual([]);
  });

  it("leaves the grid as it is where the browser cannot move nodes", () => {
    delete (Element.prototype as Movable).moveBefore;
    const g = grid("a", "b");
    expect(Object.hasOwn(g, "insertBefore")).toBe(false);
    expect(Object.hasOwn(g, "removeChild")).toBe(false);
  });
});
