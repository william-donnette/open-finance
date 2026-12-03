import {vi} from 'vitest';

// `server-only` lève une erreur hors bundle serveur Next : neutralisé pour les tests
vi.mock('server-only', () => ({}));
