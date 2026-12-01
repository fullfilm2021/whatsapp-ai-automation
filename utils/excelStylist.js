const logger = require('./logger') || console;
let ExcelJS = null;
try {
  ExcelJS = require('exceljs');
} catch (e) {
  ExcelJS = null;
}
let XLSX = null;
try {
  XLSX = require('xlsx');
} catch (e) {
  XLSX = null;
}

// Built-in Premium Color Palettes
const PALETTES = {
  blue: { header: '1F4E79', headerText: 'FFFFFF', stripe: 'F8F9FA', total: 'EAECEE', border: '103559' },
  navy: { header: '1B365D', headerText: 'FFFFFF', stripe: 'F4F6F9', total: 'E2E8F0', border: '0F233F' },
  green: { header: '1E8449', headerText: 'FFFFFF', stripe: 'F0F9F4', total: 'D5F5E3', border: '145A32' },
  emerald: { header: '0B6623', headerText: 'FFFFFF', stripe: 'EBF5FB', total: 'D4EFDF', border: '064516' },
  teal: { header: '117A65', headerText: 'FFFFFF', stripe: 'E8F8F5', total: 'D1F2EB', border: '0E6251' },
  purple: { header: '5B2C6F', headerText: 'FFFFFF', stripe: 'F5EEF8', total: 'E8DAEF', border: '4A235A' },
  red: { header: '7B241C', headerText: 'FFFFFF', stripe: 'FDEDEC', total: 'FADBD8', border: '641E16' },
  maroon: { header: '641E16', headerText: 'FFFFFF', stripe: 'F9EBEA', total: 'F2D7D5', border: '511811' },
  dark: { header: '2E4053', headerText: 'FFFFFF', stripe: 'F2F4F4', total: 'D5D8DC', border: '1B2631' },
  gold: { header: 'B9770E', headerText: 'FFFFFF', stripe: 'FEF9E7', total: 'FCF3CF', border: '9A6307' },
  orange: { header: 'BA4A00', headerText: 'FFFFFF', stripe: 'FBEEE6', total: 'FEDBB9', border: '933A00' },
  black: { header: '1C2833', headerText: 'FFFFFF', stripe: 'F2F3F4', total: 'D5D8DC', border: '11171D' }
};

/**
 * Resolves color palette based on color name or custom HEX string
 */
function resolvePalette(themeOrHex) {
  if (!themeOrHex) return PALETTES.blue;

  const cleanInput = String(themeOrHex).trim().toLowerCase().replace('#', '');

  // 1. Match named built-in palettes
  if (PALETTES[cleanInput]) {
    return PALETTES[cleanInput];
  }

  // Bengali / Natural language aliases
  if (cleanInput.includes('green') || cleanInput.includes('সবুজ')) return PALETTES.green;
  if (cleanInput.includes('red') || cleanInput.includes('লাল')) return PALETTES.red;
  if (cleanInput.includes('purple') || cleanInput.includes('বেগুনি')) return PALETTES.purple;
  if (cleanInput.includes('yellow') || cleanInput.includes('gold') || cleanInput.includes('হলুদ')) return PALETTES.gold;
  if (cleanInput.includes('black') || cleanInput.includes('kalo') || cleanInput.includes('কালো')) return PALETTES.black;
  if (cleanInput.includes('teal')) return PALETTES.teal;
  if (cleanInput.includes('orange') || cleanInput.includes('কমলা')) return PALETTES.orange;
  if (cleanInput.includes('dark') || cleanInput.includes('dark_gray')) return PALETTES.dark;

  // 2. Custom Hex color provided (e.g. "27AE60" or "#27AE60")
  if (/^[0-9a-fA-F]{6}$/.test(cleanInput)) {
    return {
      header: cleanInput.toUpperCase(),
      headerText: 'FFFFFF',
      stripe: 'F8F9FA',
      total: 'EAECEE',
      border: cleanInput.toUpperCase()
    };
  }

  return PALETTES.blue;
}

/**
 * Utility to generate A4 print-ready and beautifully styled Excel (.xlsx) buffers.
 */
class ExcelStylist {
  /**
   * Builds an A4 print-optimized, styled Excel file buffer from 2D row array (Array of Arrays)
   * @param {Array<Array<any>>} rows - Tabular data rows (Row 0 is header)
   * @param {Object} options - Custom options (sheetName, theme, color)
   * @returns {Promise<Buffer>} .xlsx file buffer
   */
  static async createStylishBuffer(rows, options = {}) {
    if (!rows || !Array.isArray(rows) || rows.length === 0) {
      throw new Error('Invalid tabular rows provided to ExcelStylist');
    }

    const sheetName = options.sheetName || 'Report';
    const themeChoice = options.theme || options.color || 'blue';
    const palette = resolvePalette(themeChoice);

    // If ExcelJS is installed, generate full A4 styled sheet
    if (ExcelJS) {
      const workbook = new ExcelJS.Workbook();
      workbook.creator = 'WhatsApp AI Engine';
      workbook.lastModifiedBy = 'WhatsApp AI Engine';
      workbook.created = new Date();

      const worksheet = workbook.addWorksheet(sheetName, {
        pageSetup: {
          paperSize: 9, // Standard A4 Paper
          orientation: 'portrait',
          fitToPage: true,
          fitToWidth: 1, // Fit all columns into 1 page width for clean printing
          fitToHeight: 0,
          margins: {
            left: 0.5,
            right: 0.5,
            top: 0.75,
            bottom: 0.75,
            header: 0.3,
            footer: 0.3
          }
        },
        views: [{ showGridLines: true }]
      });

      // 1. Populate rows
      rows.forEach(r => worksheet.addRow(r));

      const rowCount = worksheet.rowCount;

      // 2. Style Header Row (Row 1)
      const headerRow = worksheet.getRow(1);
      headerRow.height = 28;
      headerRow.eachCell({ includeEmpty: true }, (cell) => {
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: palette.header }
        };
        cell.font = {
          name: 'Calibri',
          color: { argb: palette.headerText },
          bold: true,
          size: 11
        };
        cell.alignment = {
          vertical: 'middle',
          horizontal: 'center',
          wrapText: true
        };
        cell.border = {
          top: { style: 'thin', color: { argb: palette.border } },
          left: { style: 'thin', color: { argb: palette.border } },
          bottom: { style: 'medium', color: { argb: palette.border } },
          right: { style: 'thin', color: { argb: palette.border } }
        };
      });

      // 3. Style Data Rows (Row 2 onwards)
      for (let rIdx = 2; rIdx <= rowCount; rIdx++) {
        const row = worksheet.getRow(rIdx);
        const isEven = rIdx % 2 === 0;
        const isLastRow = rIdx === rowCount && rowCount > 3;

        // Check if last row is a summary / total row
        const firstCellVal = String(row.getCell(1).value || '').toLowerCase();
        const isTotalRow = isLastRow && (
          firstCellVal.includes('total') ||
          firstCellVal.includes('sum') ||
          firstCellVal.includes('subtotal') ||
          firstCellVal.includes('মোট') ||
          firstCellVal.includes('সর্বমোট')
        );

        row.height = isTotalRow ? 24 : 20;

        row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
          const rawVal = cell.value;
          const isNumber = typeof rawVal === 'number' || (!isNaN(rawVal) && rawVal !== '' && !isNaN(parseFloat(rawVal)));

          if (isTotalRow) {
            cell.fill = {
              type: 'pattern',
              pattern: 'solid',
              fgColor: { argb: palette.total }
            };
            cell.font = {
              name: 'Calibri',
              bold: true,
              size: 11,
              color: { argb: '000000' }
            };
            cell.border = {
              top: { style: 'thin', color: { argb: '000000' } },
              bottom: { style: 'double', color: { argb: '000000' } },
              left: { style: 'thin', color: { argb: 'D9D9D9' } },
              right: { style: 'thin', color: { argb: 'D9D9D9' } }
            };
          } else {
            cell.fill = {
              type: 'pattern',
              pattern: 'solid',
              fgColor: { argb: isEven ? palette.stripe : 'FFFFFF' }
            };
            cell.font = {
              name: 'Calibri',
              size: 10,
              color: { argb: '212529' }
            };
            cell.border = {
              top: { style: 'thin', color: { argb: 'E9ECEF' } },
              bottom: { style: 'thin', color: { argb: 'E9ECEF' } },
              left: { style: 'thin', color: { argb: 'E9ECEF' } },
              right: { style: 'thin', color: { argb: 'E9ECEF' } }
            };
          }

          // Alignment based on data type
          cell.alignment = {
            vertical: 'middle',
            horizontal: isNumber ? 'right' : (colNumber === 1 ? 'center' : 'left'),
            wrapText: true
          };

          // Format numbers
          if (isNumber && !cell.numFmt) {
            const numVal = parseFloat(rawVal);
            if (Number.isInteger(numVal)) {
              cell.numFmt = '#,##0';
            } else {
              cell.numFmt = '#,##0.00';
            }
          }
        });
      }

      // 4. Auto-calculate Column Widths
      worksheet.columns.forEach((column) => {
        let maxLen = 10;
        column.eachCell({ includeEmpty: true }, (cell) => {
          const val = cell.value ? String(cell.value) : '';
          if (val.length > maxLen) {
            maxLen = val.length;
          }
        });
        column.width = Math.min(Math.max(maxLen + 4, 12), 40);
      });

      const buffer = await workbook.xlsx.writeBuffer();
      return Buffer.from(buffer);
    }

    // Fallback if exceljs is not yet installed on the server
    if (XLSX) {
      if (logger && logger.warn) {
        logger.warn('ExcelJS not found. Falling back to plain XLSX generation.');
      }
      const worksheet = XLSX.utils.aoa_to_sheet(rows);
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, sheetName);
      return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
    }

    throw new Error('Neither exceljs nor xlsx is available in node_modules');
  }
}

module.exports = ExcelStylist;
