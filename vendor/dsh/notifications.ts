export function notificationCopy(notification: DesktopNotification, language: string): { title: string; body: string } {
  const zh = language.startsWith('zh')
  if (notification.outcome === 'schedule-completed') return {
    title: zh ? '自动化任务完成' : 'Automation task completed',
    body: zh ? '一个自动化任务已完成。' : 'An automation task has finished.',
  }
  if (notification.outcome === 'schedule-failed') return {
    title: zh ? '自动化任务失败' : 'Automation task failed',
    body: zh ? '打开 DSH NEXT 查看详情。' : 'Open DSH NEXT for details.',
  }
  return notification.outcome === 'turn-completed' ? {
    title: notification.userMessage || (zh ? '回合已完成' : 'Turn completed'),
    body: notification.assistantMessage || (zh ? '你发起的回合已完成。' : 'A turn you started has finished.'),
  } : {
    title: zh ? '回合未能完成' : 'Turn could not finish',
    body: zh ? '打开 DSH NEXT 查看详情。' : 'Open DSH NEXT for details.',
  }
}

export function notificationEnabled(preferences: DesktopPreferences, outcome: NotificationOutcome): boolean {
  const key = { 'turn-completed': 'turnCompleted', 'turn-failed': 'turnFailed', 'schedule-completed': 'scheduleCompleted', 'schedule-failed': 'scheduleFailed' } as const
  return preferences.notifications && preferences[key[outcome]]
}
