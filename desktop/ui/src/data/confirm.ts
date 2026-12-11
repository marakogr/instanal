export function confirmAction(message: string): boolean {
  try {
    return window.confirm(message);
  } catch {
    return true;
  }
}
