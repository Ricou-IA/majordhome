/**
 * importProduits.js — import de produits d'un fournisseur depuis un fichier Excel ou CSV.
 */

import ExcelJS from 'exceljs';
import { logger } from '@lib/logger';

// =============================================================================
// CATALOGUE PRODUITS D'UN FOURNISSEUR
// =============================================================================

// =============================================================================
// IMPORT / EXPORT EXCEL
// =============================================================================

/** Colonnes du template — ordre d'affichage */
const TEMPLATE_COLUMNS = [
  'Catégorie',
  'Code Famille',
  'Gamme',
  'Marque',
  'Libellé Article',
  'Référence Fournisseurs',
  'Code EAN',
  'Tarif Public',
  'Taux de Remise',
  'Diamètre',
];

/** Supprime accents + lowercase + trim + espaces multiples → un seul */
function normalizeHeader(str) {
  return str
    .toString()
    .normalize('NFD')                      // décompose é → e + ́
    .replace(/[\u0300-\u036f]/g, '')       // supprime les diacritiques
    .toLowerCase()
    .replace(/[^a-z0-9]/g, ' ')            // remplace tout non-alphanum par espace
    .replace(/\s+/g, ' ')                  // espaces multiples → un seul
    .trim();
}

/** Mapping normalisé → champ app */
const EXCEL_COLUMN_MAP = {
  'categorie': 'category',
  'code famille': 'codeFamille',
  'gamme': 'gamme',
  'marque': 'brand',
  'libelle article': 'name',
  'libelle': 'name',
  'designation': 'name',
  'reference fournisseurs': 'reference',
  'reference fournisseur': 'reference',
  'reference': 'reference',
  'ref': 'reference',
  'code ean': 'codeEan',
  'ean': 'codeEan',
  'tarif public': 'tarifPublic',
  'prix public': 'tarifPublic',
  'taux de remise': 'tauxRemise',
  'taux remise': 'tauxRemise',
  'remise': 'tauxRemise',
  'diametre': 'diametre',
  'prix de vente': 'sellingPriceHt',
  'prix vente ht': 'sellingPriceHt',
  'pv ht': 'sellingPriceHt',
  'tva': 'defaultTvaRate',
};

/** Convertit une valeur de cellule ExcelJS (string|number|Date|object) en string nettoyée */
function cellToString(value) {
  if (value == null) return '';
  if (typeof value === 'object') {
    if (value.text) return value.text.toString();           // hyperlink { hyperlink, text }
    if (value.result != null) return value.result.toString(); // formula { formula, result }
    if (value.richText) return value.richText.map((rt) => rt.text || '').join('');
    return '';
  }
  return value.toString();
}

/** Mapping commun rows[][] (array of arrays) → produits — utilisé par xlsx + csv */
function rowsToMappedProducts(allRows) {
  if (allRows.length < 1) return [];

  const headers = allRows[0].map((v) => (v ?? '').toString());
  const headerMap = {};
  for (let i = 0; i < headers.length; i++) {
    const normalized = normalizeHeader(headers[i]);
    if (EXCEL_COLUMN_MAP[normalized]) {
      headerMap[i] = EXCEL_COLUMN_MAP[normalized];
    }
  }
  if (Object.keys(headerMap).length === 0) {
    logger.error('[Import Excel] Aucune colonne reconnue. Colonnes trouvées:', headers);
    return [];
  }

  return allRows.slice(1).map((row) => {
    const mapped = {};
    for (const [idx, appKey] of Object.entries(headerMap)) {
      mapped[appKey] = (row[idx] ?? '').toString().trim();
    }
    return mapped;
  }).filter((r) => r.name);
}

export function parseWorksheetRows(worksheet) {
  if (!worksheet) return [];
  const allRows = [];
  worksheet.eachRow({ includeEmpty: false }, (row) => {
    // row.values est 1-indexé : index 0 toujours undefined
    const values = (row.values || []).slice(1).map(cellToString);
    allRows.push(values);
  });
  return rowsToMappedProducts(allRows);
}

/** Parser CSV minimal — gère le séparateur , ou ; + champs entre guillemets + escape "" */
export function parseCsvText(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return [];

  // Détection séparateur : préfère ; si plus fréquent dans la 1ère ligne (export Excel FR)
  const semi = (lines[0].match(/;/g) || []).length;
  const comma = (lines[0].match(/,/g) || []).length;
  const sep = semi > comma ? ';' : ',';

  const parseLine = (line) => {
    const out = [];
    let cur = '';
    let inQuote = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuote && line[i + 1] === '"') { cur += '"'; i++; }
        else inQuote = !inQuote;
      } else if (ch === sep && !inQuote) {
        out.push(cur);
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur);
    return out;
  };

  return rowsToMappedProducts(lines.map(parseLine));
}

export async function downloadTemplate() {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Produits');
  ws.addRow(TEMPLATE_COLUMNS);
  ws.columns = TEMPLATE_COLUMNS.map(() => ({ width: 20 }));

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'template_produits_fournisseur.xlsx';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
