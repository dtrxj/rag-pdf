// 表单校验规则（与后端/规范对齐）。

/** 用户名：4-24 位，字母 / 数字 / 下划线。 */
export function validateUsername(value: string): string | null {
  if (!value) return '请输入用户名'
  if (!/^[A-Za-z0-9_]{4,24}$/.test(value)) {
    return '用户名需为 4-24 位字母、数字或下划线'
  }
  return null
}

const MAX_PASSWORD_LENGTH = 128
export const passwordHint = (minimum: number) => `${minimum}-${MAX_PASSWORD_LENGTH} 位，不含空格`

export function validatePassword(value: string, minimum: number): string | null {
  if (!value) return '请输入密码'
  if (value.length < minimum || value.length > MAX_PASSWORD_LENGTH) {
    return `密码长度需在 ${minimum}-${MAX_PASSWORD_LENGTH} 位之间`
  }
  if (/\s/.test(value)) return '密码不能包含空格'
  return null
}

/** 确认密码：与密码一致。 */
export function validateConfirm(password: string, confirm: string): string | null {
  if (!confirm) return '请再次输入密码'
  if (password !== confirm) return '两次输入的密码不一致'
  return null
}

