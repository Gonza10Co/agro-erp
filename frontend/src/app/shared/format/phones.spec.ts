import { clientPhones } from './phones';

describe('clientPhones', () => {
  it('une los que haya con " · " en orden', () => {
    expect(clientPhones({ telefono: '3001', telefono2: '3002', telefono3: '6082' })).toBe('3001 · 3002 · 6082');
  });

  it('salta vacíos, nulos y repetidos', () => {
    expect(clientPhones({ telefono: null, telefono2: ' 3002 ', telefono3: '' })).toBe('3002');
    expect(clientPhones({ telefono: '3001', telefono2: '3001' })).toBe('3001');
  });

  it('sin teléfonos o sin cliente da null', () => {
    expect(clientPhones({})).toBeNull();
    expect(clientPhones(null)).toBeNull();
    expect(clientPhones(undefined)).toBeNull();
  });
});
