export const l = console.log.bind(console);

/**
 * Deep log. In node console.dir goes through util.inspect (same output as before);
 * browsers ignore the options and show an expandable object.
 */
export function li(object: unknown): void {
  console.dir(object, { showHidden: false, depth: null, colors: true });
}

export function logAndReturn<T>(object: T, isDisplayed: boolean = false): T {
  if (isDisplayed) {
    l();
    li(object);
    l();
  }
  return object;
}
