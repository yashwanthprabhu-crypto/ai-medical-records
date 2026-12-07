import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { AccountSettings } from '../components/AccountSettings'
import { DepartmentAdmin } from '../components/DepartmentAdmin'
import { mockApi, NURSE_PERMISSIONS, profile, renderSignedIn } from './helpers'

const ADMIN = profile('admin', [...NURSE_PERMISSIONS, 'organization:manage'])
const cardiology = { id: 4, name: 'Cardiology', doctorCount: 2, patientCount: 7 }

describe('Settings → Departments', () => {
  it('is shown only to roles that manage the organization', async () => {
    mockApi({ 'GET /departments': { body: [cardiology] }, 'GET /organization/members': { body: [] } })
    const nurse = renderSignedIn(<AccountSettings onClose={() => undefined} />)
    expect(screen.queryByRole('heading', { name: 'Departments' })).not.toBeInTheDocument()
    nurse.unmount()
    renderSignedIn(<AccountSettings onClose={() => undefined} />, { user: ADMIN })
    expect(await screen.findByRole('heading', { name: 'Departments' })).toBeInTheDocument()
  })

  it('lists departments with counts and adds a new one', async () => {
    const user = userEvent.setup()
    const fetchMock = mockApi({
      'GET /departments': { body: [cardiology] },
      'POST /departments': (_url, init) => ({ status: 201, body: { id: 9, name: JSON.parse(String(init?.body)).name } }),
    })
    renderSignedIn(<DepartmentAdmin />, { user: ADMIN })
    expect(await screen.findByText('Cardiology')).toBeInTheDocument()
    expect(screen.getByText('2 doctors · 7 patients')).toBeInTheDocument()
    await user.type(screen.getByRole('textbox', { name: 'New department name' }), 'Neurology')
    await user.click(screen.getByRole('button', { name: 'Add department' }))
    const post = fetchMock.mock.calls.find(([input, init]) => String(input).endsWith('/departments') && init?.method === 'POST')
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({ name: 'Neurology' })
    expect(await screen.findByText('Neurology')).toBeInTheDocument()
  })

  it('renames a department inline', async () => {
    const user = userEvent.setup()
    const fetchMock = mockApi({
      'GET /departments': { body: [cardiology] },
      'PATCH /departments/4': { body: { id: 4, name: 'Heart Centre' } },
    })
    renderSignedIn(<DepartmentAdmin />, { user: ADMIN })
    await user.click(await screen.findByRole('button', { name: 'Rename Cardiology' }))
    const input = screen.getByRole('textbox', { name: 'Name for Cardiology' })
    await user.clear(input)
    await user.type(input, 'Heart Centre')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    const patch = fetchMock.mock.calls.find(([, init]) => init?.method === 'PATCH')
    expect(JSON.parse(String(patch?.[1]?.body))).toEqual({ name: 'Heart Centre' })
    expect(await screen.findByText('Heart Centre')).toBeInTheDocument()
  })

  it('asks for confirmation before deleting, and shows the server message when it is refused', async () => {
    const user = userEvent.setup()
    const fetchMock = mockApi({
      'GET /departments': { body: [cardiology] },
      'DELETE /departments/4': { status: 409, body: { message: "Reassign this department's doctors before deleting it" } },
    })
    renderSignedIn(<DepartmentAdmin />, { user: ADMIN })
    await user.click(await screen.findByRole('button', { name: 'Delete Cardiology' }))
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false)
    const row = screen.getByText('Cardiology').closest('li') as HTMLElement
    await user.click(within(row).getByRole('button', { name: 'Confirm delete' }))
    expect(await screen.findByRole('alert')).toHaveTextContent("Reassign this department's doctors before deleting it")
    await waitFor(() => expect(screen.getByText('Cardiology')).toBeInTheDocument())
  })
})
