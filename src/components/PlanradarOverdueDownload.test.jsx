import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import PlanradarOverdueDownload from './PlanradarOverdueDownload';
import { startOverdueExport, fetchOverdueExport, downloadOverdueExport } from '../planradarGate';

jest.mock('../planradarGate', () => ({
  startOverdueExport: jest.fn(),
  fetchOverdueExport: jest.fn(),
  downloadOverdueExport: jest.fn(),
}));

const BUTTON = 'Скачать список замечаний (Excel)';
const doneJob = (extra = {}) => ({ id: 'j1', status: 'done', hasFile: true, filename: 'f.xlsx', errors: [], progress: {}, ...extra });

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

test('готовый файл скачивается сразу, под кнопкой — подтверждение', async () => {
  startOverdueExport.mockResolvedValue(doneJob());
  downloadOverdueExport.mockResolvedValue();
  render(<PlanradarOverdueDownload />);
  fireEvent.click(screen.getByRole('button', { name: BUTTON }));
  expect(await screen.findByText('Файл скачан.')).toBeInTheDocument();
  expect(downloadOverdueExport).toHaveBeenCalledWith('j1', 'f.xlsx');
});

test('пока задача в очереди, показывается ожидание и кнопка заблокирована; потом файл скачивается', async () => {
  startOverdueExport.mockResolvedValue({ id: 'j1', status: 'queued', progress: { done: 0, total: 2 } });
  fetchOverdueExport.mockResolvedValue(doneJob());
  downloadOverdueExport.mockResolvedValue();
  render(<PlanradarOverdueDownload />);
  fireEvent.click(screen.getByRole('button', { name: BUTTON }));
  expect(await screen.findByText(/Ждём очереди/)).toBeInTheDocument();
  expect(screen.getByRole('button')).toBeDisabled();
  expect(await screen.findByText('Файл скачан.', {}, { timeout: 6000 })).toBeInTheDocument();
  expect(fetchOverdueExport).toHaveBeenCalledWith('j1');
}, 10000);

test('замечаний уже нет — сообщаем, файл не скачивается', async () => {
  startOverdueExport.mockResolvedValue(doneJob({ hasFile: false, filename: null }));
  render(<PlanradarOverdueDownload />);
  fireEvent.click(screen.getByRole('button', { name: BUTTON }));
  expect(await screen.findByText(/Просроченных замечаний сейчас нет/)).toBeInTheDocument();
  expect(downloadOverdueExport).not.toHaveBeenCalled();
});

test('если часть объектов не ответила, файл скачан, а пользователь предупреждён', async () => {
  startOverdueExport.mockResolvedValue(doneJob({ errors: [{ project: 'Лицей', error: 'PlanRadar 503' }] }));
  downloadOverdueExport.mockResolvedValue();
  render(<PlanradarOverdueDownload />);
  fireEvent.click(screen.getByRole('button', { name: BUTTON }));
  expect(await screen.findByText(/листе «Ошибки»/)).toBeInTheDocument();
});

test('ошибка сервера показывается, кнопку можно нажать снова', async () => {
  startOverdueExport.mockRejectedValueOnce(new Error('Выгрузка недоступна'));
  render(<PlanradarOverdueDownload />);
  fireEvent.click(screen.getByRole('button', { name: BUTTON }));
  expect(await screen.findByText(/Выгрузка недоступна/)).toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole('button', { name: BUTTON })).toBeEnabled());
});
