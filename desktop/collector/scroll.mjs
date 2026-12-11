// Executed inside the page. Return coordinates only, never DOM text/messages.
export function historyScrollPoint() {
  const candidates = [...document.querySelectorAll('div, section, main, [role="log"], [role="grid"]')]
    .map((element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      const left = Math.max(0, rect.left);
      const right = Math.min(innerWidth, rect.right);
      const top = Math.max(0, rect.top);
      const bottom = Math.min(innerHeight, rect.bottom);
      return {
        element, left, right, top, bottom,
        scrollable: /auto|scroll|overlay/.test(style.overflowY)
          && element.scrollHeight > element.clientHeight + 1,
      };
    })
    .filter(({ element, left, right, top, bottom, scrollable }) => {
      if (!scrollable || right - left < 180 || bottom - top < 120) return false;
      // The chat can start well before 30% of a maximized window. Its centre,
      // not its left edge, distinguishes it from the left-hand inbox pane.
      if ((left + right) / 2 <= innerWidth * 0.5 || right < innerWidth * 0.65) return false;
      if (element.closest('nav, [role="navigation"]')) return false;
      const x = (left + right) / 2;
      const y = (top + bottom) / 2;
      const hit = document.elementFromPoint(x, y);
      return hit && element.contains(hit);
    });
  candidates.sort((a, b) => b.right - a.right || (a.right - a.left) - (b.right - b.left));
  const pane = candidates[0];
  if (pane) return { x: (pane.left + pane.right) / 2, y: (pane.top + pane.bottom) / 2, mode: 'container' };
  // Virtualized message lists may not expose a native overflow container.
  // A wheel event in the visible message area still bubbles to their handler.
  // This is used only after the selected thread returned actual messages.
  return { x: innerWidth * 0.7, y: innerHeight * 0.5, mode: 'viewport' };
}

export async function scrollHistory(page, { wheelFallback = false } = {}) {
  const point = await page.evaluate(historyScrollPoint);
  await page.mouse.move(point.x, point.y);
  if (wheelFallback) {
    await page.mouse.wheel(0, -6000);
    return point.mode;
  }

  // Focus the message scroller without clicking messages, links or attachments.
  // Home must never land in the compose field or move the left inbox instead.
  const focus = await page.evaluateHandle(({ x, y }) => {
    const hit = document.elementFromPoint(x, y);
    if (!hit || hit.closest('input, textarea, [contenteditable="true"], [role="textbox"]')) return null;
    let element = hit;
    while (element && element !== document.body) {
      if (/auto|scroll|overlay/.test(getComputedStyle(element).overflowY)
        && element.scrollHeight > element.clientHeight + 1) break;
      element = element.parentElement;
    }
    if (!element || element === document.body) {
      element = hit.closest('[role="log"], [role="grid"], main, [role="main"]') ?? hit.parentElement;
    }
    if (!element || element.closest('nav, [role="navigation"]')) return null;
    const tabindex = element.getAttribute('tabindex');
    element.setAttribute('tabindex', '-1');
    element.focus({ preventScroll: true });
    return { element, tabindex };
  }, point);
  try {
    if (await focus.evaluate((state) => Boolean(state && document.activeElement === state.element))) {
      await page.keyboard.press('Home');
    } else {
      await page.mouse.wheel(0, -6000);
    }
  } finally {
    await focus.evaluate((state) => {
      if (!state) return;
      if (state.tabindex === null) state.element.removeAttribute('tabindex');
      else state.element.setAttribute('tabindex', state.tabindex);
    }).catch(() => {});
    await focus.dispose();
  }
  return point.mode;
}
