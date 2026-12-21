/** True when the view shows the end of the list, give or take a few pixels of rounding and padding. */
export function nearBottom(scrollTop: number, clientHeight: number, scrollHeight: number, slack = 24): boolean {
  return scrollHeight - scrollTop - clientHeight <= slack;
}
