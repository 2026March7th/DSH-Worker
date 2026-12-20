const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
export function isSkillName(name: string): boolean {
  return SKILL_NAME.test(name)
}
