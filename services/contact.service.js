/**
 * Contact Import, Parser & Deduplication Service
 */

const fs = require('fs');
const path = require('path');
const csv = require('csv-parser');
const xlsx = require('xlsx');
const { normalizePhoneNumber } = require('../utils/helpers');

class ContactService {
  /**
   * Parse CSV or Excel File and extract contact numbers + variable fields
   * @param {string} filePath 
   * @returns {Promise<Array<{ phone: string, name?: string, [key: string]: any }>>}
   */
  async parseContactFile(filePath) {
    const ext = path.extname(filePath).toLowerCase();

    if (ext === '.csv') {
      return this.parseCsv(filePath);
    } else if (ext === '.xlsx' || ext === '.xls') {
      return this.parseExcel(filePath);
    } else {
      throw new Error(`Unsupported file extension: ${ext}`);
    }
  }

  /**
   * Parse CSV File
   */
  parseCsv(filePath) {
    return new Promise((resolve, reject) => {
      const results = [];
      fs.createReadStream(filePath)
        .pipe(csv())
        .on('data', (data) => results.push(data))
        .on('end', () => {
          resolve(this.normalizeAndDeduplicate(results));
        })
        .on('error', (err) => reject(err));
    });
  }

  /**
   * Parse Excel File
   */
  parseExcel(filePath) {
    const workbook = xlsx.readFile(filePath);
    const sheetName = workbook.SheetNames[0];
    const sheet = workbook.Sheets[sheetName];
    const rawData = xlsx.utils.sheet_to_json(sheet);
    return this.normalizeAndDeduplicate(rawData);
  }

  /**
   * Normalize phone numbers to E.164 (no '+') & remove duplicates
   */
  normalizeAndDeduplicate(rawList) {
    const seen = new Set();
    const cleanList = [];

    for (const item of rawList) {
      if (!item || typeof item !== 'object') continue;

      // Find key matching phone / mobile / number / contact / jid after trimming
      const phoneKey = Object.keys(item).find(k => /phone|mobile|number|contact|jid/i.test(String(k).trim()));
      
      let rawPhone = phoneKey ? item[phoneKey] : null;
      if (!rawPhone) {
        // Fallback: search values for first numeric/phone candidate string
        rawPhone = Object.values(item).find(val => {
          if (!val) return false;
          const cleaned = String(val).replace(/[^0-9]/g, '');
          return cleaned.length >= 7 && cleaned.length <= 15;
        }) || Object.values(item)[0];
      }

      if (!rawPhone) continue;
      // Normalize to E.164 without '+' (strips formatting, auto-prefixes Indian numbers, rejects LIDs)
      const cleanPhone = normalizePhoneNumber(String(rawPhone));

      if (cleanPhone.length >= 7 && !seen.has(cleanPhone)) {
        seen.add(cleanPhone);
        cleanList.push({
          ...item,
          phone: cleanPhone
        });
      }
    }

    return cleanList;
  }
}

module.exports = new ContactService();
