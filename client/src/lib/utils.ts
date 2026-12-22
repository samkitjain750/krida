import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
export function cn(...inputs: ClassValue[]) { return twMerge(clsx(inputs)); }
export const LETTERS = ['B', 'I', 'N', 'G', 'O'] as const;
export const letterFor = (n: number) => LETTERS[Math.floor((n - 1) / 15)];
export const formatTime = (d: string | Date) => new Date(d).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
