import 'server-only';
import {existsSync, readFileSync} from 'node:fs';
import path from 'node:path';
import {ASSET_CLASS_CODES, ENVELOPES, FI_DEFINITIONS, type AssetClassCode, type Envelope, type FiDefinition} from '@core/interfaces/finance';
import {DATA_DIR} from '@server/env';
import {z} from 'zod';

/**
 * Chargeur optionnel de catalogue de reprise (`data/personal-catalog.json`, ignoré par Git et Docker).
 * Permet à chaque utilisateur qui importe ses fichiers Excel historiques ou Maybe Finance de mapper
 * ses colonnes/comptes personnels sans jamais exposer ses établissements dans le code source public.
 */

export interface PersonalCatalogAccount {
	readonly key: string;
	readonly name: string;
	readonly institution: string;
	readonly assetClass: AssetClassCode;
	readonly envelope: Envelope;
	/** Feuille et en-tête de colonne dans Banque.xlsx */
	readonly excel?: {sheet: string; column: string};
	/** Nom du compte dans Maybe Finance */
	readonly maybeName?: string;
	/** Valorisation saisie à la main */
	readonly manual?: boolean;
	readonly annualRate?: number;
}

export interface PersonalCatalogLoan {
	readonly key: string;
	readonly name: string;
	readonly excelColumn?: string;
	readonly maybeName?: string;
	readonly monthlyPaymentCents?: number;
}

export interface PersonalProfileDefaults {
	readonly fiDefinition?: FiDefinition;
	readonly seriousInvestmentStart?: string;
	readonly similarSalaryStart?: string;
	readonly yearStart?: string;
}

export interface PersonalCatalog {
	readonly accounts: ReadonlyArray<PersonalCatalogAccount>;
	readonly loans: ReadonlyArray<PersonalCatalogLoan>;
	readonly profileDefaults?: PersonalProfileDefaults;
}

const accountSchema = z.object({
	key: z.string().min(1),
	name: z.string().min(1),
	institution: z.string().min(1),
	assetClass: z.enum(ASSET_CLASS_CODES),
	envelope: z.enum(ENVELOPES),
	excel: z.object({sheet: z.string().min(1), column: z.string().min(1)}).optional(),
	maybeName: z.string().min(1).optional(),
	manual: z.boolean().optional(),
	annualRate: z.number().optional(),
});

const loanSchema = z.object({
	key: z.string().min(1),
	name: z.string().min(1),
	excelColumn: z.string().min(1).optional(),
	maybeName: z.string().min(1).optional(),
	monthlyPaymentCents: z.number().int().optional(),
});

const profileDefaultsSchema = z.object({
	fiDefinition: z.enum(FI_DEFINITIONS).optional(),
	seriousInvestmentStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
	similarSalaryStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
	yearStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

const catalogSchema = z.object({
	accounts: z.array(accountSchema).default([]),
	loans: z.array(loanSchema).default([]),
	profileDefaults: profileDefaultsSchema.optional(),
});

const EMPTY_CATALOG: PersonalCatalog = {accounts: [], loans: []};

/** Chemin par défaut du catalogue local optionnel (dans `DATA_DIR`, jamais versionné). */
export const personalCatalogPath = (): string => path.join(DATA_DIR, 'personal-catalog.json');

/**
 * Lit et valide `data/personal-catalog.json` s'il existe ; renvoie un catalogue vide sinon.
 */
export const loadPersonalCatalog = (filePath: string = personalCatalogPath()): PersonalCatalog => {
	if (!existsSync(filePath)) {
		return EMPTY_CATALOG;
	}
	const raw: unknown = JSON.parse(readFileSync(filePath, 'utf8'));
	return catalogSchema.parse(raw);
};
