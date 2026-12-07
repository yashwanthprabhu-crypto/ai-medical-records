import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import { RecordFormModal } from '../components/RecordForm'
import { SearchBox } from '../components/SearchBox'
import { AuthPage } from '../pages/AuthPages'
import { RecordDetailPage } from '../pages/RecordDetailPage'
import { RecordListPage } from '../pages/RecordListPage'
import { mockApi, NURSE_PERMISSIONS, profile, RECEPTIONIST_PERMISSIONS, renderSignedIn } from './helpers'

const visit = { id: 9, visitDate: '2026-02-03', reasonForVisit: 'Annual check', diagnosis: 'Synthetic diagnosis', patientId: 5, doctorId: 7, patient: { id: 5, firstName: 'Ada', lastName: 'Example', patientId: 'MRN-1' } }

describe('SearchBox', () => {
  it('focuses with Ctrl+K and clears with Escape', async () => {
    const user = userEvent.setup()
    let value = 'ada'
    render(<SearchBox value={value} onChange={(next) => { value = next }} placeholder="Search" label="Search records" />)
    const input = screen.getByRole('searchbox', { name: 'Search records' })
    expect(input).not.toHaveFocus()
    await user.keyboard('{Control>}k{/Control}')
    expect(input).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(value).toBe('')
  })
})

describe('AuthPage', () => {
  it('shows "check your email" after sign-up without an invitation, without signing in', async () => {
    const user = userEvent.setup()
    mockApi({ 'POST /users/register': { status: 202, body: { message: 'Check your email to finish creating your account.', developmentVerificationUrl: 'http://localhost:5173/verify-email?token=abc' } } })
    let signedIn = false
    render(<MemoryRouter><AuthPage onSignedIn={() => { signedIn = true }} /></MemoryRouter>)
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    await user.type(screen.getByLabelText('Email address'), 'new@example.test')
    await user.type(screen.getByLabelText('Password'), 'synthetic-password-1')
    await user.type(screen.getByLabelText('Confirm password'), 'synthetic-password-1')
    await user.click(screen.getByRole('button', { name: /Create account/ }))
    expect(await screen.findByText('Check your email to finish creating your account.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Open development link/ })).toHaveAttribute('href', 'http://localhost:5173/verify-email?token=abc')
    expect(signedIn).toBe(false)
  })

  it('shows the server error when sign-in fails', async () => {
    const user = userEvent.setup()
    mockApi({ 'POST /users/login': { status: 401, body: { message: 'Invalid email or password' } } })
    render(<MemoryRouter><AuthPage onSignedIn={() => undefined} /></MemoryRouter>)
    await user.type(screen.getByLabelText('Email address'), 'someone@example.test')
    await user.type(screen.getByLabelText('Password'), 'wrong-password')
    await user.click(screen.getByRole('button', { name: /Sign in/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password')
  })
})

describe('RecordListPage', () => {
  it('lists records from the server, searches on the server, and opens a record on click', async () => {
    const user = userEvent.setup()
    const fetchMock = mockApi({
      'GET /visits': (url) => ({ body: url.searchParams.get('search') === 'zzz' ? [] : [visit], total: url.searchParams.get('search') === 'zzz' ? 0 : 1 }),
    })
    renderSignedIn(<RecordListPage />, { path: '/visits', route: '/:type' })
    expect(await screen.findByText('Annual check')).toBeInTheDocument()
    expect(screen.getAllByText('Synthetic diagnosis').length).toBeGreaterThan(0)

    await user.type(screen.getByRole('searchbox', { name: 'Search visits' }), 'zzz')
    expect(await screen.findByText('No matching records')).toBeInTheDocument()
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes('search=zzz'))).toBe(true)
  })

  it('shows receptionists that clinical details are restricted and hides actions they cannot take', async () => {
    mockApi({ 'GET /visits': { body: [{ ...visit, diagnosis: null }], total: 1 }, 'GET /doctors': { body: [], total: 0 } })
    renderSignedIn(<RecordListPage />, { path: '/visits', route: '/:type', user: profile('receptionist', RECEPTIONIST_PERMISSIONS) })
    expect((await screen.findAllByText('Clinical details restricted')).length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: /Add visit/ })).toBeInTheDocument()
  })

  const departments = [
    { id: 4, name: 'Cardiology', doctorCount: 2, patientCount: 7 },
    { id: 5, name: 'ENT', doctorCount: 1, patientCount: 3 },
  ]
  const doctor = { id: 7, firstName: 'Grace', lastName: 'Synthetic', doctorCode: 'DR-1', department: { id: 4, name: 'Cardiology' } }
  const lastRequest = (fetchMock: ReturnType<typeof mockApi>, path: string) =>
    new URL(String(fetchMock.mock.calls.map(([input]) => String(input)).filter((input) => input.includes(path)).at(-1)), 'http://localhost')

  it('filters doctors by department, including "No department", and keeps the filter in the URL', async () => {
    const user = userEvent.setup()
    const fetchMock = mockApi({ 'GET /departments': { body: departments }, 'GET /doctors': { body: [doctor], total: 1 } })
    renderSignedIn(<RecordListPage />, { path: '/doctors', route: '/:type' })
    const filter = await screen.findByRole('combobox', { name: 'Filter by department' })
    await waitFor(() => expect(within(filter).getByRole('option', { name: 'Cardiology (2)' })).toBeInTheDocument())
    expect(within(filter).getByRole('option', { name: 'No department' })).toBeInTheDocument()
    await user.selectOptions(filter, 'Cardiology (2)')
    await waitFor(() => expect(lastRequest(fetchMock, '/doctors').searchParams.get('departmentId')).toBe('4'))
    expect(lastRequest(fetchMock, '/doctors').searchParams.get('offset')).toBe('0')
    await user.selectOptions(filter, 'No department')
    await waitFor(() => expect(lastRequest(fetchMock, '/doctors').searchParams.get('departmentId')).toBe('none'))
  })

  it('shows patient counts on the patients filter and reads the filter from the URL', async () => {
    const fetchMock = mockApi({ 'GET /departments': { body: departments }, 'GET /patients': { body: [], total: 0 } })
    renderSignedIn(<RecordListPage />, { path: '/patients?department=5', route: '/:type' })
    const filter = await screen.findByRole('combobox', { name: 'Filter by department' })
    await waitFor(() => expect(within(filter).getByRole('option', { name: 'ENT (3)' })).toBeInTheDocument())
    expect(within(filter).queryByRole('option', { name: 'No department' })).not.toBeInTheDocument()
    expect(filter).toHaveValue('5')
    const firstPatientRequest = fetchMock.mock.calls.map(([input]) => String(input)).find((input) => input.includes('/patients'))
    expect(new URL(String(firstPatientRequest), 'http://localhost').searchParams.get('departmentId')).toBe('5')
  })

  it('falls back to all departments when the URL names an unknown department', async () => {
    const fetchMock = mockApi({ 'GET /departments': { body: departments }, 'GET /patients': { body: [], total: 0 } })
    renderSignedIn(<RecordListPage />, { path: '/patients?department=999', route: '/:type' })
    const filter = await screen.findByRole('combobox', { name: 'Filter by department' })
    await waitFor(() => expect(filter).toHaveValue(''))
    await waitFor(() => expect(lastRequest(fetchMock, '/patients').searchParams.has('departmentId')).toBe(false))
  })

  it('has no department filter on visits', async () => {
    mockApi({ 'GET /visits': { body: [], total: 0 }, 'GET /departments': { body: departments } })
    renderSignedIn(<RecordListPage />, { path: '/visits', route: '/:type' })
    expect(await screen.findByText(/No visits yet|No matching records/)).toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: 'Filter by department' })).not.toBeInTheDocument()
  })

  it('hides the Add button without write permission', async () => {
    mockApi({ 'GET /doctors': { body: [], total: 0 } })
    renderSignedIn(<RecordListPage />, { path: '/doctors', route: '/:type', user: profile('nurse', NURSE_PERMISSIONS) })
    expect(await screen.findByText('No doctors yet')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Add doctor/ })).not.toBeInTheDocument()
  })
})

describe('RecordDetailPage', () => {
  it('shows a visit with links, and only the actions the role allows', async () => {
    mockApi({ 'GET /visits/9': { body: { ...visit, doctor: { id: 7, firstName: 'Grace', lastName: 'Synthetic', doctorCode: 'DR-1' }, documents: [] } } })
    renderSignedIn(<RecordDetailPage />, { path: '/visits/9', route: '/:type/:id' })
    expect(await screen.findByRole('heading', { name: 'Annual check' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Ada Example · MRN-1' })).toHaveAttribute('href', '/patients/5')
    expect(screen.getByRole('link', { name: 'Dr. Grace Synthetic' })).toHaveAttribute('href', '/doctors/7')
    expect(screen.getByRole('button', { name: /Edit/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Delete/ })).not.toBeInTheDocument()
  })

  it('shows a doctor\'s department by name', async () => {
    mockApi({ 'GET /doctors/7': { body: { id: 7, firstName: 'Grace', lastName: 'Synthetic', doctorCode: 'DR-1', departmentId: 4, department: { id: 4, name: 'Cardiology' }, visits: [] } } })
    renderSignedIn(<RecordDetailPage />, { path: '/doctors/7', route: '/:type/:id' })
    const term = await screen.findByText('Department')
    expect(term.nextElementSibling).toHaveTextContent('Cardiology')
  })

  it('deletes after confirmation and returns to the list', async () => {
    const user = userEvent.setup()
    const fetchMock = mockApi({ 'GET /patients/5': { body: { ...visit.patient, visits: [], documents: [] } }, 'DELETE /patients/5': { body: {} } })
    renderSignedIn(<RecordDetailPage />, { path: '/patients/5', route: '/:type/:id', user: profile('admin', [...NURSE_PERMISSIONS, 'patient:delete']) })
    await user.click(await screen.findByRole('button', { name: /Delete/ }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText(/all of their visits/)).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText('Other page')).toBeInTheDocument()
    expect(fetchMock.mock.calls.some(([input, init]) => String(input).endsWith('/patients/5') && init?.method === 'DELETE')).toBe(true)
  })
})

describe('RecordFormModal', () => {
  it('leaves clinical fields out for receptionists', () => {
    mockApi({ 'GET /doctors': { body: [], total: 0 } })
    renderSignedIn(<RecordFormModal type="visits" onClose={() => undefined} onSaved={() => undefined} />, { user: profile('receptionist', RECEPTIONIST_PERMISSIONS) })
    expect(screen.getByLabelText(/Reason for visit/)).toBeInTheDocument()
    expect(screen.queryByLabelText(/Diagnosis/)).not.toBeInTheDocument()
    expect(screen.getByText('Clinical fields are hidden for your role.')).toBeInTheDocument()
  })

  it('sends only the changed fields when editing', async () => {
    const user = userEvent.setup()
    const fetchMock = mockApi({ 'PATCH /patients/5': { body: { id: 5 } } })
    let saved = false
    const patient = { id: 5, firstName: 'Ada', lastName: 'Example', patientId: 'MRN-1', phone: '555-0100' }
    renderSignedIn(<RecordFormModal type="patients" record={patient} onClose={() => undefined} onSaved={() => { saved = true }} />)
    const phone = screen.getByLabelText('Phone')
    await user.clear(phone)
    await user.type(phone, '555-0199')
    await user.click(screen.getByRole('button', { name: /Save changes/ }))
    await waitFor(() => expect(saved).toBe(true))
    const patch = fetchMock.mock.calls.find(([, init]) => init?.method === 'PATCH')
    expect(JSON.parse(String(patch?.[1]?.body))).toEqual({ phone: '555-0199' })
  })
})
