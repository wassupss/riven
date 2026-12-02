// A team's colour, by its index. A palette of its own rather than the avatar
// hues: those start at red, and a team marked in red, amber or green reads as a
// pane that failed, is waiting, or is done, which is what those colours mean
// everywhere else in the app.
const TEAM_COLORS = ['#a18fff', '#4cc3c0', '#5aa9ff', '#e58fc8', '#8f9bff', '#c58fff']

export const TEAM_COLOR_COUNT = TEAM_COLORS.length

export function teamColor(i: number | undefined): string {
  const n = TEAM_COLORS.length
  return TEAM_COLORS[((((i ?? 0) % n) + n) % n)]
}
