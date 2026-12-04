import { describe, expect, it, vi } from 'vitest'
import { apiList, apiRequest, ApiError, listPath, unwrap, UNAUTHORIZED_EVENT } from '../api/client'
import { dateKey, fileSizeLabel, initials } from '../lib/format'
import { buildPayload, hasAccess, RECORDS, roleLabel, visibleFields } from '../lib/records'
import type { Patient } from '../types'
import { mockApi } from './helpers'

describe('api client', () => {
  it('unwraps the { success, data } envelope, even twice', () => {
    expect(unwrap({ success: true, data: { success: true, data: [1] } })).toEqual([1])
    expect(unwrap([2])).toEqual([2])
  })

  it('builds list URLs without empty parameters', () => {
    expect(listPath('/patients', { search: '', limit: 10, sort: 'name', status: undefined })).toBe('/patients?limit=10&sort=name')
    expect(listPath('/patients')).toBe('/patients')
  })

  it('reads the total from X-Total-Count', async () => {
    mockApi({ 'GET /patients': { body: [{ id: 1 }], total: 42 } })
    await expect(apiList('/patients', { limit: 1 })).resolves.toEqual({ items: [{ id: 1 }], total: 42 })
  })

  it('throws ApiError with the server message and status', async () => {
    mockApi({ 'POST /patients': { status: 400, body: { statusCode: 400, message: 'firstName should not be empty; patientId should not be empty' } } })
    const error = await apiRequest('/patients', { method: 'POST', body: '{}' }).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(ApiError)
    expect((error as ApiError).status).toBe(400)
    expect((error as ApiError).message).toBe('firstName should not be empty; patientId should not be empty')
  })

  it('announces a lost session on 401, but not for wrong credentials', async () => {
    const listener = vi.fn()
    window.addEventListener(UNAUTHORIZED_EVENT, listener)
    mockApi({
      'GET /patients': { status: 401, body: { message: 'Your session has ended' } },
      'POST /users/login': { status: 401, body: { message: 'Invalid email or password' } },
    })
    await apiRequest('/patients').catch(() => undefined)
    expect(listener).toHaveBeenCalledTimes(1)
    await apiRequest('/users/login', { method: 'POST', body: '{}' }).catch(() => undefined)
    expect(listener).toHaveBeenCalledTimes(1)
    window.removeEventListener(UNAUTHORIZED_EVENT, listener)
  })
})

describe('record helpers', () => {
  const patient = { id: 5, firstName: 'Ada', lastName: 'Example', patientId: 'MRN-1', phone: '555', allergies: 'Synthetic' } as Patient

  it('sends only non-empty values when creating', () => {
    const fields = RECORDS.visits.fields
    expect(buildPayload({ visitDate: '2026-01-02', patientId: '5', doctorId: '7', reasonForVisit: ' Check ', diagnosis: '' }, fields))
      .toEqual({ visitDate: '2026-01-02', patientId: 5, doctorId: 7, reasonForVisit: 'Check' })
  })

  it('sends only changed fields when editing, and null to clear a field', () => {
    const fields = RECORDS.patients.fields
    const values = { firstName: 'Ada', lastName: 'Example', patientId: 'MRN-1', phone: '', allergies: 'Synthetic', email: 'ada@example.test', dateOfBirth: '', gender: '', chronicConditions: '' }
    expect(buildPayload(values, fields, patient)).toEqual({ phone: null, email: 'ada@example.test' })
  })

  it('hides clinical fields without clinical access', () => {
    expect(visibleFields('visits', false).map((field) => field.name)).not.toContain('diagnosis')
    expect(visibleFields('visits', true).map((field) => field.name)).toContain('diagnosis')
    expect(visibleFields('patients', false).map((field) => field.name)).not.toContain('allergies')
  })

  it('grants workspace access only to staff roles in an organization', () => {
    expect(hasAccess({ role: 'nurse', organizationId: 1 })).toBe(true)
    expect(hasAccess({ role: 'pending', organizationId: 1 })).toBe(false)
    expect(hasAccess({ role: 'nurse', organizationId: null })).toBe(false)
    expect(hasAccess({ role: 'records', organizationId: 1 })).toBe(true)
    expect(hasAccess({ role: 'intake', organizationId: 1 })).toBe(true)
  })

  it('labels roles for admins', () => {
    expect(roleLabel('records')).toBe('Medical records')
    expect(roleLabel('intake')).toBe('Intake only')
    expect(roleLabel('pending')).toBe('No access')
    expect(roleLabel('unknown-role')).toBe('unknown-role')
  })
})

describe('format helpers', () => {
  it('formats dates, sizes and initials', () => {
    expect(dateKey(new Date(2026, 0, 5))).toBe('2026-01-05')
    expect(fileSizeLabel(2048)).toBe('2 KB')
    expect(fileSizeLabel(3 * 1024 * 1024)).toBe('3.0 MB')
    expect(initials('ada', 'example')).toBe('AE')
    expect(initials()).toBe('MR')
  })
})
