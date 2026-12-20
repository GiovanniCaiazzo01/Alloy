const measure = /^([+-]?(?:\d*\.)?\d+(?:[eE][+-]?\d+)?)(px|rem|ms|s)$/
const hexColor = /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i

export function checkPrecision(value, path) {
  if (typeof value === 'number' && Math.abs(value) > Number.MAX_SAFE_INTEGER) {
    console.error('warning: ' + path + ' may lose integer precision')
  } else if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) checkPrecision(child, path + '.' + key)
  }
}

function inferType(value) {
  if (typeof value === 'number') return 'number'
  if (typeof value !== 'string') return
  if (hexColor.test(value)) return 'color'
  const unit = measure.exec(value)?.[2]
  if (unit) return unit.endsWith('s') ? 'duration' : 'dimension'
}

function valueOfToken(value, type, importing, path) {
  if (importing && typeof value === 'string') {
    if (/^\{[^{}]+\}$/.test(value)) return value
    if (type === 'dimension' || type === 'duration') {
      const size = measure.exec(value)
      if (!size || !Number.isFinite(Number(size[1]))) throw new Error(path + ': unsupported ' + type + ' ' + value)
      const amount = Number(size[1])
      checkPrecision(amount, path)
      return { value: amount, unit: size[2] }
    }
    if (type === 'color' && hexColor.test(value)) {
      const hex = value.length <= 5 ? value.slice(1).replace(/./g, '$&$&') : value.slice(1)
      const channels = hex.match(/../g).map(pair => parseInt(pair, 16) / 255)
      const color = { colorSpace: 'srgb', components: channels.slice(0, 3) }
      if (channels.length === 4) color.alpha = channels[3]
      return color
    }
  }
  if (!importing && value && typeof value === 'object') {
    if ('$ref' in value) {
      const match = /^#\/(.+)\/\$value$/.exec(value.$ref)
      if (!match || Object.keys(value).length !== 1) throw new Error(path + ': unsupported component pointer')
      return '{' + match[1].replaceAll('/', '.').replaceAll('~1', '/').replaceAll('~0', '~') + '}'
    }
    if ((type === 'dimension' || type === 'duration') && typeof value.value === 'number' && Object.keys(value).length === 2) {
      return String(value.value) + value.unit
    }
    if (type === 'color' && value.colorSpace === 'srgb' && Array.isArray(value.components) &&
        value.components.length === 3 && Object.keys(value).every(k => ['components', 'colorSpace', 'alpha'].includes(k))) {
      const channels = [...value.components]
      if ('alpha' in value) channels.push(value.alpha)
      if (channels.every(c => Number.isFinite(c) && c >= 0 && c <= 1 && Number.isInteger(c * 255))) {
        return '#' + channels.map(c => (c * 255).toString(16).padStart(2, '0')).join('')
      }
    }
  }
  return value
}

export function dictionary(root, importing) {
  const [typeKey, valueKey, commentKey] = importing ? ['type', 'value', 'comment'] : ['$type', '$value', '$description']
  const [typeOut, valueOut, commentOut] = importing ? ['$type', '$value', '$description'] : ['type', 'value', 'comment']

  function visit(group, path, inherited) {
    if (!group || typeof group !== 'object' || Array.isArray(group)) throw new Error(path + ': expected token or group')
    const result = Object.create(null)
    let type = group[typeKey] ?? inherited
    if (importing && type === undefined) {
      type = inferType(group.value)
      if (type) result.$type = type
    }
    for (const [key, value] of Object.entries(group)) {
      const location = path + '.' + key
      if (key === typeKey) result[typeOut] = value
      else if (key === commentKey) result[commentOut] = value
      else if (key === valueKey) result[valueOut] = valueOfToken(value, type, importing, location)
      else if ([typeOut, valueOut, commentOut].includes(key)) throw new Error(location + ': reserved interchange name')
      else if (!importing && (key === '$extends' || key === '$root' || value?.alloy?.expression)) {
        throw new Error(location + ': unsupported Style Dictionary mapping')
      } else if (Object.hasOwn(group, valueKey) || key.startsWith('$')) {
        console.error('warning: ' + location + ' omitted in conversion')
      } else result[key] = visit(value, location, type)
    }
    return result
  }

  checkPrecision(root, 'tokens')
  return visit(root, 'tokens')
}
