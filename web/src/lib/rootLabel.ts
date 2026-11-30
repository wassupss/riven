// A root folder's label: its last two folders ("hs-playground/riven"). Two roots of
// one repo still differ by their parent, and a long path does not have to fit the rail.
export function lastTwo(p: string): string {
  return p.replace(/\/+$/, '').split('/').slice(-2).join('/') || p
}
