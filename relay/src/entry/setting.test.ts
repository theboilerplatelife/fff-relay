import { setting, textSetting } from './setting'

describe('relay → a number from the environment', () => {
  it('a whole number of zero or more → that number', () => {
    expect(setting('100', 12)).toBe(100)
    expect(setting('0', 90)).toBe(0)
  })

  it('unset, or set to nothing → the default, not zero', () => {
    expect(setting(undefined, 90)).toBe(90)
    expect(setting('', 90)).toBe(90)
    expect(setting('   ', 90)).toBe(90)
  })

  it('anything else → the default', () => {
    expect(setting('-1', 90)).toBe(90)
    expect(setting('1.5', 90)).toBe(90)
    expect(setting('ninety', 90)).toBe(90)
  })
})

describe('relay → text from the environment', () => {
  it('given → as it was given', () => {
    expect(textSetting('/data/relay', './here')).toBe('/data/relay')
  })

  it('unset, or set to nothing → the default', () => {
    expect(textSetting(undefined, './here')).toBe('./here')
    expect(textSetting('', './here')).toBe('./here')
    expect(textSetting('  ', './here')).toBe('./here')
  })
})
