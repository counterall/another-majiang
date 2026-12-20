export type Box = { left: number; top: number; width: number; height: number };

// 返回把元素的屏幕外框换回布局坐标的函数。触屏竖拿时 #root 整体旋转 90°，getBoundingClientRect
// 返回的是旋转后的外框；#root 固定在左上角且 transform-origin 为左上角，所以它的 transform 就是
// 布局到屏幕的映射，用逆矩阵换回来。只读一次 #root 的样式，同一帧内多次测量共用。
export function layoutMapper(inside: Element): (element: Element) => Box {
  const shell = inside.closest("#root");
  const shellTransform = shell ? getComputedStyle(shell).transform : "none";
  const toLayout = shellTransform === "none" ? new DOMMatrix() : new DOMMatrix(shellTransform).inverse();
  return element => {
    const r = element.getBoundingClientRect();
    const points = [[r.left, r.top], [r.right, r.top], [r.left, r.bottom], [r.right, r.bottom]]
      .map(([x, y]) => toLayout.transformPoint({ x, y }));
    const xs = points.map(p => p.x), ys = points.map(p => p.y);
    const left = Math.min(...xs), top = Math.min(...ys);
    return { left, top, width: Math.max(...xs) - left, height: Math.max(...ys) - top };
  };
}
