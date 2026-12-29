import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import AccountPage from '../src/pages/AccountPage.jsx'

vi.mock('../src/contexts/AuthContext.jsx', () => ({
  useAuth: () => ({ user: { username: 'alice', email: 'alice@example.com' } }),
}))
vi.mock('../src/utils/request.js', () => ({
  default: { put: async () => { throw { response: { data: { detail: [
    { msg: 'Value error, 用户名必须以字母或数字开头' },
  ] } } } } },
}))

it('shows field errors as text and applies the password minimum on both inputs', async () => {
  render(<MemoryRouter><AccountPage /></MemoryRouter>)
  for (const label of ['新密码', '确认新密码']) {
    expect(screen.getByLabelText(label)).toHaveAttribute('minlength', '12')
  }
  fireEvent.change(screen.getByLabelText('用户名'), { target: { value: '-alice' } })
  fireEvent.click(screen.getByRole('button', { name: '保存', exact: true }))
  expect(await screen.findByRole('alert')).toHaveTextContent('用户名必须以字母或数字开头')
  expect(screen.getByLabelText('用户名')).toHaveValue('-alice')
})
