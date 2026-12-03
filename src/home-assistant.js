const https = require('https')
const http = require('http')

const TIMEOUT_MS = 8000
const ID_RE = /^[a-z0-9_]+\.[a-z0-9_]+$/

const DEFAULT_SERVICES = {
  switch: 'toggle',
  light: 'toggle',
  fan: 'toggle',
  input_boolean: 'toggle',
  siren: 'toggle',
  cover: 'toggle',
  valve: 'toggle',
  button: 'press',
  input_button: 'press',
  script: 'turn_on',
  scene: 'turn_on',
  automation: 'trigger'
}

const DOMAIN_ICONS = {
  light: '💡',
  lock: '🔒',
  fan: '🌀',
  cover: '🪟',
  valve: '🚰',
  siren: '🚨',
  scene: '🎬',
  script: '📜',
  automation: '⚙️',
  switch: '🔌',
  input_boolean: '🔌'
}

// Buttons, scenes and scripts have no state worth showing on the button itself.
const STATELESS_DOMAINS = new Set(['button', 'input_button', 'scene', 'script', 'automation'])
const OPENING_CLASSES = new Set(['door', 'garage_door', 'opening', 'window'])

function isId(value) {
  return typeof value === 'string' && ID_RE.test(value)
}

function titleCase(name) {
  return String(name).replace(/[_-]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase())
}

function defaultIcon(entity) {
  const [domain, object] = entity.split('.')
  if (object.includes('gate')) return '🚧'
  if (object.includes('garage')) return '🚗'
  if (object.includes('door')) return '🚪'
  return DOMAIN_ICONS[domain] || '🔘'
}

function cleanId(value) {
  const id = typeof value === 'string' ? value.trim().toLowerCase() : ''
  return isId(id) ? id : null
}

function normalizeButtons(list) {
  if (!Array.isArray(list)) return []
  const out = []
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue
    const entity = cleanId(raw.entity)
    if (!entity) continue
    const data = raw.data && typeof raw.data === 'object' && !Array.isArray(raw.data) ? raw.data : null
    out.push({
      entity,
      action: cleanId(raw.action),
      data,
      stateEntity: cleanId(raw.stateEntity),
      label: typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim() : titleCase(entity.split('.')[1]),
      icon: typeof raw.icon === 'string' && raw.icon.trim() ? raw.icon.trim() : defaultIcon(entity),
      confirm: raw.confirm === true
    })
  }
  return out
}

// A lock has no toggle action, so it unlocks when locked and locks otherwise.
function resolveAction(button, state) {
  if (button.action) {
    const [domain, service] = button.action.split('.')
    return { domain, service }
  }
  const domain = button.entity.split('.')[0]
  if (domain === 'lock') return { domain, service: state && state.state === 'locked' ? 'unlock' : 'lock' }
  if (DEFAULT_SERVICES[domain]) return { domain, service: DEFAULT_SERVICES[domain] }
  return { domain: 'homeassistant', service: 'toggle' }
}

function describeState(button, control, status) {
  const result = { available: !control || control.state !== 'unavailable', active: null, text: null, kind: null }
  const source = button.stateEntity ? status : control
  if (!source || !isId(source.entity_id)) return result
  const domain = source.entity_id.split('.')[0]
  if (!button.stateEntity && STATELESS_DOMAINS.has(domain)) return result
  const state = String(source.state)
  if (state === 'unavailable' || state === 'unknown') {
    result.text = state === 'unavailable' ? 'Unavailable' : 'Unknown'
    return result
  }
  const attrs = source.attributes || {}
  if (domain === 'cover' || domain === 'valve' || (domain === 'binary_sensor' && OPENING_CLASSES.has(attrs.device_class))) {
    result.kind = 'door'
    const open = domain === 'binary_sensor' ? state === 'on' : state !== 'closed'
    result.active = open
    if (state === 'opening') result.text = 'Opening…'
    else if (state === 'closing') result.text = 'Closing…'
    else result.text = open ? 'Open' : 'Closed'
    return result
  }
  if (domain === 'lock') {
    result.kind = 'lock'
    result.active = state !== 'locked'
    result.text = titleCase(state)
    return result
  }
  if (state === 'on' || state === 'off') {
    result.kind = 'onoff'
    result.active = state === 'on'
    result.text = state === 'on' ? 'On' : 'Off'
    return result
  }
  result.text = attrs.unit_of_measurement ? state + ' ' + attrs.unit_of_measurement : titleCase(state)
  return result
}

function connectionError(err) {
  const code = err && err.code
  if (code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' ||
      code === 'DEPTH_ZERO_SELF_SIGNED_CERT' ||
      code === 'SELF_SIGNED_CERT_IN_CHAIN') {
    return new Error('Home Assistant certificate is not trusted by this system.')
  }
  if (code === 'CERT_HAS_EXPIRED') return new Error('Home Assistant certificate has expired.')
  if (code === 'ERR_TLS_CERT_ALTNAME_INVALID') return new Error('Home Assistant certificate does not match the host name.')
  return new Error('Could not reach Home Assistant: ' + ((err && err.message) || 'connection failed'))
}

function statusError(status, json, text) {
  let message
  if (status === 401) message = 'Home Assistant rejected the token.'
  else if (status === 403) message = 'Home Assistant refused access for this token.'
  else {
    const detail = (json && typeof json.message === 'string' && json.message) || (text && text.length < 200 ? text.trim() : '')
    message = 'Home Assistant answered HTTP ' + status + (detail ? ': ' + detail : '.')
  }
  const err = new Error(message)
  err.status = status
  return err
}

function request(ha, method, path, body) {
  return new Promise((resolve, reject) => {
    let u
    try {
      u = new URL(ha.url)
      if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('bad scheme')
    } catch (err) {
      reject(new Error('Invalid Home Assistant URL.'))
      return
    }
    const secure = u.protocol === 'https:'
    const payload = body == null ? null : JSON.stringify(body)
    const headers = { Authorization: 'Bearer ' + ha.token, Accept: 'application/json' }
    if (payload != null) {
      headers['Content-Type'] = 'application/json'
      headers['Content-Length'] = Buffer.byteLength(payload)
    }
    const req = (secure ? https : http).request({
      hostname: u.hostname,
      port: u.port || (secure ? 443 : 80),
      path: u.pathname.replace(/\/+$/, '') + path,
      method,
      headers,
      rejectUnauthorized: !ha.allowSelfSigned
    }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString()
        let json = null
        try {
          json = text ? JSON.parse(text) : null
        } catch (err) {}
        if (res.statusCode >= 200 && res.statusCode < 300) resolve(json)
        else reject(statusError(res.statusCode, json, text))
      })
    })
    req.on('error', (err) => reject(connectionError(err)))
    req.setTimeout(TIMEOUT_MS, () => req.destroy(new Error('timed out')))
    if (payload != null) req.write(payload)
    req.end()
  })
}

function getConfig(ha) {
  return request(ha, 'GET', '/api/config')
}

function getState(ha, entityId) {
  return request(ha, 'GET', '/api/states/' + encodeURIComponent(entityId)).catch((err) => {
    if (err.status === 404) throw new Error(entityId + ' was not found in Home Assistant.')
    throw err
  })
}

function callService(ha, domain, service, data) {
  return request(ha, 'POST', '/api/services/' + encodeURIComponent(domain) + '/' + encodeURIComponent(service), data || {})
}

module.exports = { normalizeButtons, resolveAction, describeState, getConfig, getState, callService }
