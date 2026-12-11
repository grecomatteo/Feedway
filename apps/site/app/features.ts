// What the panel already does. The landing describes the finished product; every feature still
// false here shows an «In arrivo» mark. At the end of each tappa, set to true what has shipped and
// update the README in the same PR (Matteo, 23/11, D-122).
export const SHIPPED = {
  notifications: true, // 0.14.0
  calendar: true, // 0.15.0
  editorialPlan: true, // 0.15.0
  calendarSync: false, // calendar on Google or Apple
  shootings: false,
  clientLink: true, // 0.16.0
  clientPrint: true, // 0.16.0: print or PDF of the calendar and the plan
  agencyBrand: true, // 0.16.0: the agency's logo and colour in the link and the emails
  chats: true, // 0.16.0: Claude, ChatGPT and Claude Code through MCP
  clientApproval: false, // version 1.1
  clientUploads: true, // 0.20.0: «Chiedi file al cliente», a link to upload into the client's library
  stats: true, // 0.19.0
  reports: true, // 0.19.0: PDF report with the agency's logo, and the CSV
  bestTime: false,
  costs: false, // hours, contracts and margin per client
  tasks: false, // version 1.5
  notes: false, // notes, internal guides, client card
  dailyDigest: true, // 0.14.0
  pushNotifications: false,
  tiktok: false,
  linkedin: false,
} as const satisfies Record<string, boolean>

export type Feature = keyof typeof SHIPPED

export function isShipped(feature: Feature | undefined): boolean {
  return feature === undefined || SHIPPED[feature]
}
