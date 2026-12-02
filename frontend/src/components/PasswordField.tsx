import { useState, type ComponentProps } from 'react'

export function PasswordField(props: Omit<ComponentProps<'input'>, 'type'>) {
  const [visible, setVisible] = useState(false)
  return (
    <div className="password-control">
      <input {...props} type={visible ? 'text' : 'password'} />
      <button type="button" className="password-visibility" aria-controls={props.id}
        onClick={() => setVisible((current) => !current)}>{visible ? '隐藏密码' : '显示密码'}</button>
    </div>
  )
}
