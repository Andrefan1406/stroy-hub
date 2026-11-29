import { planradarBlockMessage, planradarItemText } from './planradarGate';

jest.mock('firebase/auth', () => ({ getAuth: jest.fn() }));

test('у особого отдела (ОГЭ, Фасад, ОВ ВК) перед объектом стоит отдел, у остальных текст прежний', () => {
  expect(planradarItemText({ project: 'Спорт 2', count: 3, department: 'ОГЭ' })).toBe('ОГЭ: Спорт 2 — 3 шт.');
  expect(planradarItemText({ project: 'Лицей', count: 1 })).toBe('Лицей — 1 шт.');
});

test('в общем сообщении объекты разных корзин перечислены через запятую', () => {
  const msg = planradarBlockMessage([
    { project: 'Жилой дом поз.63', count: 5 },
    { project: 'Экополис', count: 2, department: 'ОВ, ВК' },
  ]);
  expect(msg).toContain('Жилой дом поз.63 — 5 шт., ОВ, ВК: Экополис — 2 шт.');
  expect(msg.startsWith('Подача заявок недоступна: есть не закрытые замечания в PlanRadar')).toBe(true);
});
