/**
 * Banglarbhumi Land Records Web Controller
 * Directorate of Land Records & Surveys, Govt. of West Bengal
 */

const fs = require('fs');
const path = require('path');
const banglarbhumiService = require('../services/banglarbhumi.service');
const banglarbhumiRorPiService = require('../services/banglarbhumiRorPi.service');
const banglarbhumiTrackerService = require('../services/banglarbhumiTracker.service');
const baileysService = require('../services/baileys.service');
const { resolveTargetSession } = require('./message.controller');
const ApiResponse = require('../utils/response');
const logger = require('../utils/logger');
const { formatJid, normalizePhoneNumber } = require('../utils/helpers');

class BanglarbhumiController {
  /**
   * Get Current Citizen Authentication Status
   */
  async getStatus(req, res) {
    try {
      const status = banglarbhumiService.getStatus();
      return ApiResponse.success(res, status, 'Banglarbhumi authentication status retrieved.');
    } catch (err) {
      return ApiResponse.error(res, err.message, 500);
    }
  }

  /**
   * Trigger Login OTP to Registered Citizen Mobile
   */
  async triggerOtp(req, res) {
    try {
      const result = await banglarbhumiService.triggerLoginOtp();
      if (result.success) {
        return ApiResponse.success(res, result, result.message);
      } else {
        return ApiResponse.error(res, result.message || 'OTP generation failed.', 400);
      }
    } catch (err) {
      return ApiResponse.error(res, err.message, 500);
    }
  }

  /**
   * Submit Login OTP to Authenticate Session
   */
  async verifyOtp(req, res) {
    try {
      const { otp } = req.body;
      if (!otp) {
        return ApiResponse.error(res, 'OTP is required.', 400);
      }
      const result = await banglarbhumiService.submitLoginOtp(otp);
      if (result.success) {
        return ApiResponse.success(res, result, result.message);
      } else {
        return ApiResponse.error(res, result.message || 'OTP verification failed.', 400);
      }
    } catch (err) {
      return ApiResponse.error(res, err.message, 500);
    }
  }

  /**
   * Fetch West Bengal District List
   */
  async getDistricts(req, res) {
    try {
      const districts = await banglarbhumiService.getDistricts();
      return ApiResponse.success(res, districts, 'Districts fetched successfully.');
    } catch (err) {
      return ApiResponse.error(res, err.message, 500);
    }
  }

  /**
   * Fetch Blocks for a District
   */
  async getBlocks(req, res) {
    try {
      const { dcode } = req.params;
      const blocks = await banglarbhumiService.getBlocks(dcode);
      return ApiResponse.success(res, blocks, `Blocks for district ${dcode} fetched successfully.`);
    } catch (err) {
      return ApiResponse.error(res, err.message, 500);
    }
  }

  /**
   * Fetch Mouzas for a District & Block
   */
  async getMouzas(req, res) {
    try {
      const { dcode, bcode } = req.params;
      const mouzas = await banglarbhumiService.getMouzas(dcode, bcode);
      return ApiResponse.success(res, mouzas, `Mouzas fetched successfully.`);
    } catch (err) {
      return ApiResponse.error(res, err.message, 500);
    }
  }

  /**
   * Execute Search (Smart One-Line or Dropdown Driven)
   */
  async search(req, res) {
    try {
      const {
        query: naturalQuery,
        type,
        dcode,
        bcode,
        mcode,
        plotNo,
        bataNo,
        khatianNo,
        districtName,
        blockName,
        mouzaName,
        jlNo,
        live
      } = req.body;

      const forceLive = live === true || req.query?.live === 'true' || /\blive\b/i.test(naturalQuery || '');

      // Mode A: Smart Natural Text Query
      if (naturalQuery && naturalQuery.trim()) {
        const cleanQuery = naturalQuery.replace(/\blive\b/gi, '').replace(/\s+/g, ' ').trim();
        const parsed = await banglarbhumiService.parseQueryLocationAndDetails(cleanQuery);
        if (!parsed || !parsed.loc || !parsed.qNum) {
          return ApiResponse.error(res, 'মৌজা ও দাগ বা খতিয়ান নম্বর সঠিকভাবে শনাক্ত করা যায়নি। উদাহরণ: "Pingla jl 15 plot 316/531"', 400);
        }

        const loc = parsed.loc;
        if (parsed.isKhatian) {
          const khatianData = await banglarbhumiService.fetchKhatianWithCache(loc.dcode, loc.bcode, loc.mcode, parsed.qNum, '', forceLive, loc);
          if (!khatianData || !khatianData.success) {
            return ApiResponse.error(res, khatianData?.message || 'খতিয়ানের কোনো তথ্য পাওয়া যায়নি।', 404);
          }
          return ApiResponse.success(res, {
            recordType: 'khatian',
            data: khatianData,
            location: loc,
            svgMap: null,
            isFromCache: Boolean(khatianData.isFromCache),
            isLive: Boolean(khatianData.isLive),
            savedAt: khatianData.savedAt
          }, 'Khatian information fetched successfully.');
        } else {
          const plotData = await banglarbhumiService.fetchPlotWithCache(loc.dcode, loc.bcode, loc.mcode, parsed.qNum, parsed.bataNum || '', forceLive, loc);
          if (!plotData || !plotData.success) {
            return ApiResponse.error(res, plotData?.message || 'দাগের কোনো তথ্য পাওয়া যায়নি।', 404);
          }

          let svgMap = '';
          if (plotData.mapFeatures && plotData.mapFeatures.length > 0) {
            const targetPtsr = plotData.mapTargetPlot || plotData.bataNoOnly || (String(plotData.plotNo).includes('/') ? String(plotData.plotNo).split('/')[1].trim() : String(plotData.plotNo).trim());
            svgMap = banglarbhumiService.generateCadastralMapSvg(plotData.mapFeatures, targetPtsr, 520, 280, plotData.isParentMapFallback);
          }

          return ApiResponse.success(res, {
            recordType: 'plot',
            data: plotData,
            location: loc,
            svgMap,
            isFromCache: Boolean(plotData.isFromCache),
            isLive: Boolean(plotData.isLive),
            savedAt: plotData.savedAt
          }, 'Plot information fetched successfully.');
        }
      }

      // Mode B: Dropdown Selection
      if (!dcode || !bcode || !mcode) {
        return ApiResponse.error(res, 'জেলা, ব্লক এবং মৌজা নির্বাচন করা বাধ্যতামূলক।', 400);
      }

      const fullBcode = await banglarbhumiService.ensureFullBcode(dcode, bcode);

      let cleanMouza = mouzaName || '';
      let derivedJl = jlNo || '';
      if (!derivedJl && cleanMouza) {
        const jlMatch = cleanMouza.match(/\[\s*0*(\d+)\s*\]/);
        if (jlMatch) derivedJl = jlMatch[1];
      }
      if (cleanMouza.includes(']')) {
        cleanMouza = cleanMouza.split(']').pop().trim();
      }

      const locationObj = {
        dcode: String(dcode),
        bcode: fullBcode,
        mcode: String(mcode),
        districtName: districtName || '',
        blockName: blockName || '',
        mouzaName: cleanMouza || mouzaName || '',
        jlNo: derivedJl
      };

      // Auto-fallback blockName if missing
      if (!locationObj.blockName || locationObj.blockName === '-') {
        const cleanB = String(fullBcode).split('_')[0];
        const blocks = await banglarbhumiService.getBlocks(dcode);
        const blk = blocks.find(b => (b.blockKey?.bcode || b.bcode) === cleanB);
        if (blk) {
          locationObj.blockName = blk.eng_bname || blk.uni_bname || blk.blockName || '';
        }
      }

      const isKhatianSearch = type === 'khatian' || (!type && khatianNo && !plotNo);
      if (isKhatianSearch) {
        const cleanKh = String(khatianNo || '').trim();
        if (!cleanKh) {
          return ApiResponse.error(res, 'খতিয়ান নম্বর দিন।', 400);
        }
        const khatianData = await banglarbhumiService.fetchKhatianWithCache(dcode, fullBcode, mcode, cleanKh, '', forceLive, locationObj);
        if (!khatianData || !khatianData.success) {
          return ApiResponse.error(res, khatianData?.message || 'খতিয়ানের কোনো তথ্য পাওয়া যায়নি।', 404);
        }
        return ApiResponse.success(res, {
          recordType: 'khatian',
          data: khatianData,
          location: locationObj,
          svgMap: null,
          isFromCache: Boolean(khatianData.isFromCache),
          isLive: Boolean(khatianData.isLive),
          savedAt: khatianData.savedAt
        }, 'Khatian information fetched successfully.');
      } else {
        const cleanP = String(plotNo || '').trim();
        const cleanB = String(bataNo || '').trim();
        if (!cleanP) {
          return ApiResponse.error(res, 'দাগ নম্বর দিন।', 400);
        }
        const plotData = await banglarbhumiService.fetchPlotWithCache(dcode, fullBcode, mcode, cleanP, cleanB, forceLive, locationObj);
        if (!plotData || !plotData.success) {
          return ApiResponse.error(res, plotData?.message || 'দাগের কোনো তথ্য পাওয়া যায়নি।', 404);
        }

        let svgMap = '';
        if (plotData.mapFeatures && plotData.mapFeatures.length > 0) {
          const targetPtsr = plotData.mapTargetPlot || plotData.bataNoOnly || (String(plotData.plotNo).includes('/') ? String(plotData.plotNo).split('/')[1].trim() : String(plotData.plotNo).trim());
          svgMap = banglarbhumiService.generateCadastralMapSvg(plotData.mapFeatures, targetPtsr, 520, 280, plotData.isParentMapFallback);
        }

        return ApiResponse.success(res, {
          recordType: 'plot',
          data: plotData,
          location: locationObj,
          svgMap,
          isFromCache: Boolean(plotData.isFromCache),
          isLive: Boolean(plotData.isLive),
          savedAt: plotData.savedAt
        }, 'Plot information fetched successfully.');
      }
    } catch (err) {
      logger.error(`[BanglarbhumiController Search Error]: ${err.message}`);
      return ApiResponse.error(res, err.message, 500);
    }
  }

  /**
   * Generate & Download Official A4 PDF Slip
   */
  async generatePdf(req, res) {
    try {
      const { type, data, location } = req.body;

      let targetData = data;
      let targetLocation = location;

      if (!targetData) {
        const lastRec = banglarbhumiService.lastQueriedRecord;
        if (lastRec && lastRec.data) {
          targetData = lastRec.data;
          targetLocation = lastRec.location;
        }
      }

      if (!targetData) {
        return ApiResponse.error(res, 'কোনো রেকর্ড পাওয়া যায়নি। প্রথমে দাগ বা খতিয়ান সার্চ করুন।', 400);
      }

      let pdfPath = null;
      let outFileName = 'Banglarbhumi_Record.pdf';

      if (type === 'khatian' || targetData.khatianNo) {
        pdfPath = banglarbhumiService.generateKhatianPdf(targetData, targetLocation);
        const cleanKh = String(targetData.khatianNo).replace(/[\/\\]/g, '_');
        outFileName = `Banglarbhumi_Khatian_${cleanKh}.pdf`;
      } else {
        pdfPath = banglarbhumiService.generatePlotPdf(targetData, targetLocation);
        const cleanPlot = String(targetData.plotNo).replace(/[\/\\]/g, '_');
        outFileName = `Banglarbhumi_Dag_${cleanPlot}.pdf`;
      }

      if (pdfPath && fs.existsSync(pdfPath)) {
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${outFileName}"`);
        return res.sendFile(path.resolve(pdfPath));
      } else {
        return ApiResponse.error(res, 'PDF জেনারেট করা সম্ভব হয়নি।', 500);
      }
    } catch (err) {
      logger.error(`[BanglarbhumiController PDF Error]: ${err.message}`);
      return ApiResponse.error(res, err.message, 500);
    }
  }

  /**
   * Send Generated Official PDF Directly to Client via WhatsApp
   */
  async sendToWhatsApp(req, res) {
    try {
      const { recipientPhone, sessionId, type, data, location } = req.body;
      if (!recipientPhone) {
        return ApiResponse.error(res, 'প্রাপকের হোয়াটসঅ্যাপ নম্বর (Mobile Number) দিন।', 400);
      }

      const targetSession = await resolveTargetSession(sessionId, req.user, recipientPhone);

      let targetData = data || banglarbhumiService.lastQueriedRecord?.data;
      let targetLocation = location || banglarbhumiService.lastQueriedRecord?.location;

      if (!targetData) {
        return ApiResponse.error(res, 'দাগ বা খতিয়ানের ডেটা পাওয়া যায়নি।', 400);
      }

      let pdfPath = null;
      let fileName = 'Banglarbhumi_Record.pdf';
      let caption = '';
      const jlText = targetLocation?.jlNo ? ` (জে.এল. ${targetLocation.jlNo})` : '';

      if (type === 'khatian' || targetData.khatianNo) {
        pdfPath = banglarbhumiService.generateKhatianPdf(targetData, targetLocation);
        const cleanKh = String(targetData.khatianNo).replace(/[\/\\]/g, '_');
        fileName = `Banglarbhumi_Khatian_${cleanKh}.pdf`;
        const creationDateText = targetData.creationDate ? `\n🗓️ তৈরির তারিখ: *${targetData.creationDate}*` : '';
        caption = `📋 *বাংলার ভূমি - খতিয়ানের তথ্য (Parcha) স্লিপ*\n📍 মৌজা: *${targetLocation?.mouzaName || ''}*${jlText}\n📜 খতিয়ান নং: *${targetData.khatianNo}*\n👤 রায়ত: *${targetData.ownerName}*\n📐 মোট জমি: *${targetData.totalLand}*${creationDateText}\n\n🖨️ _A4 সাইজ প্রিন্ট আউট করার জন্য কম্পিউটারাইজড তথ্য স্লিপ সংযুক্ত করা হলো।_\nPowered by *Avinandan eServices*`;
      } else {
        pdfPath = banglarbhumiService.generatePlotPdf(targetData, targetLocation);
        const cleanPlot = String(targetData.plotNo).replace(/[\/\\]/g, '_');
        fileName = `Banglarbhumi_Dag_${cleanPlot}.pdf`;
        caption = `📋 *বাংলার ভূমি - দাগের তথ্য স্লিপ*\n📍 মৌজা: *${targetLocation?.mouzaName || ''}*${jlText}\n🏷️ দাগ নং: *${targetData.plotNo}* (${targetData.classification || ''})\n📐 মোট জমি: *${targetData.totalAreaAcre} একর (${targetData.totalAreaSatak} শতক)*\n\n🖨️ _A4 সাইজ প্রিন্ট আউট করার জন্য কম্পিউটারাইজড তথ্য স্লিপ সংযুক্ত করা হলো।_\nPowered by *Avinandan eServices*`;
      }

      if (pdfPath && fs.existsSync(pdfPath)) {
        const jid = formatJid(recipientPhone);
        await baileysService.sendMediaMessage(targetSession, jid, 'document', pdfPath, caption, fileName);
        return ApiResponse.success(res, { recipient: jid, fileName, sessionId: targetSession }, `হোয়াটসঅ্যাপে সফলভাবে স্লিপ পাঠানো হয়েছে (+${recipientPhone})!`);
      } else {
        return ApiResponse.error(res, 'PDF তৈরি করতে ব্যর্থ হয়েছে।', 500);
      }
    } catch (err) {
      logger.error(`[BanglarbhumiController Send WhatsApp Error]: ${err.message}`);
      return ApiResponse.error(res, err.message, 500);
    }
  }

  /**
   * Get Saved Land Records History
   */
  async getHistory(req, res) {
    try {
      const { limit = 50, offset = 0, search = '' } = req.query;
      const history = await banglarbhumiService.getSavedHistory(limit, offset, search);
      return ApiResponse.success(res, history, 'Saved records history retrieved successfully.');
    } catch (err) {
      logger.error(`[BanglarbhumiController getHistory Error]: ${err.message}`);
      return ApiResponse.error(res, err.message, 500);
    }
  }

  /**
   * Delete a Saved Land Record
   */
  async deleteHistory(req, res) {
    try {
      const { id } = req.params;
      if (!id) {
        return ApiResponse.error(res, 'Record ID is required.', 400);
      }
      const ok = await banglarbhumiService.deleteSavedRecord(id);
      if (ok) {
        return ApiResponse.success(res, { id }, 'রেকর্ড সফলভাবে মুছে ফেলা হয়েছে।');
      } else {
        return ApiResponse.error(res, 'রেকর্ড মুছে ফেলা সম্ভব হয়নি।', 400);
      }
    } catch (err) {
      logger.error(`[BanglarbhumiController deleteHistory Error]: ${err.message}`);
      return ApiResponse.error(res, err.message, 500);
    }
  }

  /**
   * Direct Download / Stream of A4 PDF Slip for a Saved History Record by ID
   */
  async getRecordPdfById(req, res) {
    try {
      const { id } = req.params;
      if (!id) {
        return ApiResponse.error(res, 'Record ID is required.', 400);
      }

      const { query } = require('../config/database');
      const rows = await query('SELECT * FROM banglarbhumi_records WHERE id = ? LIMIT 1', [id]);
      if (!rows || rows.length === 0) {
        return ApiResponse.error(res, 'রেকর্ড পাওয়া যায়নি।', 404);
      }

      const row = rows[0];
      let data = {};
      let location = {};
      try { data = typeof row.data_json === 'string' ? JSON.parse(row.data_json) : row.data_json; } catch (_) {}
      try { location = typeof row.location_json === 'string' ? JSON.parse(row.location_json) : row.location_json; } catch (_) {}

      let pdfPath = null;
      let outFileName = `Banglarbhumi_Record_${id}.pdf`;

      if (row.record_type === 'khatian' || data.khatianNo) {
        pdfPath = banglarbhumiService.generateKhatianPdf(data, location);
        const cleanKh = String(data.khatianNo || row.query_number).replace(/[\/\\]/g, '_');
        outFileName = `Banglarbhumi_Khatian_${cleanKh}.pdf`;
      } else {
        pdfPath = banglarbhumiService.generatePlotPdf(data, location);
        const cleanPlot = String(data.plotNo || row.query_number).replace(/[\/\\]/g, '_');
        outFileName = `Banglarbhumi_Dag_${cleanPlot}.pdf`;
      }

      if (pdfPath && fs.existsSync(pdfPath)) {
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${outFileName}"`);
        return fs.createReadStream(pdfPath).pipe(res);
      } else {
        return ApiResponse.error(res, 'PDF তৈরি করতে ব্যর্থ হয়েছে।', 500);
      }
    } catch (err) {
      logger.error(`[BanglarbhumiController getRecordPdfById Error]: ${err.message}`);
      return ApiResponse.error(res, err.message, 500);
    }
  }

  /**
   * Download / Query Official Signed ROR / PI / PLM Copy
   * Supports JSON metadata or direct PDF file streaming via ?download=true
   */
  async getSignedPdf(req, res) {
    try {
      const appliNo = req.body?.appliNo || req.query?.appliNo;
      const forceRefresh = req.body?.forceRefresh === true || req.query?.forceRefresh === 'true';
      const isDownloadStream = req.query?.download === 'true';

      if (!appliNo) {
        return ApiResponse.error(res, 'আবেদন নম্বর (Application No / URN) আবশ্যক।', 400);
      }

      const result = await banglarbhumiRorPiService.downloadSignedPdf(appliNo, { forceRefresh });

      if (result.success && result.pdfPath && fs.existsSync(result.pdfPath)) {
        if (isDownloadStream) {
          const fileName = `${appliNo.toUpperCase()}_Signed.pdf`;
          res.setHeader('Content-Type', 'application/pdf');
          res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
          return fs.createReadStream(result.pdfPath).pipe(res);
        }
        return ApiResponse.success(res, result, result.message);
      } else {
        return ApiResponse.error(res, result.message || 'স্বাক্ষরিত কপি খুঁজে পাওয়া যায়নি।', 400, result);
      }
    } catch (err) {
      logger.error(`[BanglarbhumiController getSignedPdf Error]: ${err.message}`);
      return ApiResponse.error(res, err.message, 500);
    }
  }

  /**
   * Send Signed ROR / PI / PLM PDF to WhatsApp Number
   */
  async sendSignedPdfToWhatsApp(req, res) {
    try {
      const { appliNo, recipientPhone, sessionId, forceRefresh } = req.body;
      if (!appliNo) {
        return ApiResponse.error(res, 'আবেদন নম্বর (Application No / URN) আবশ্যক।', 400);
      }
      if (!recipientPhone) {
        return ApiResponse.error(res, 'প্রাপকের ফোন নম্বর আবশ্যক।', 400);
      }

      const targetSession = await resolveTargetSession(sessionId, req.user, recipientPhone);

      // Check if document PDF already exists in database
      const { query } = require('../config/database');
      const apps = await query('SELECT * FROM banglarbhumi_applications WHERE urn = ? LIMIT 1', [appliNo]);
      let localPdfPath = (apps && apps[0] && apps[0].pdf_path && fs.existsSync(apps[0].pdf_path)) ? apps[0].pdf_path : null;

      let result = null;
      if (localPdfPath && !forceRefresh) {
        result = { success: true, status: 'SIGNED', pdfPath: localPdfPath, data: apps[0] };
      } else {
        result = await banglarbhumiRorPiService.downloadSignedPdf(appliNo, { forceRefresh: Boolean(forceRefresh) });
      }

      if (!result.success || !result.pdfPath || !fs.existsSync(result.pdfPath)) {
        return ApiResponse.error(res, result.message || 'স্বাক্ষরিত কপি এখনও প্রস্তুত হয়নি। BL&LRO অফিস থেকে অনুমোদন ও ডিজিটাল সই বাকি রয়েছে।', 400, result);
      }

      // Update application delivery status if tracked
      if (apps && apps[0]) {
        await query(
          `UPDATE banglarbhumi_applications SET status = 'DELIVERED', delivered_at = NOW(), pdf_path = ? WHERE id = ?`,
          [result.pdfPath, apps[0].id]
        ).catch(() => {});
      }

      const d = result.data || {};
      const appNo = d.appli_no || appliNo;
      const urn = d.urn || appliNo;
      const docTitle = String(appliNo).toUpperCase().startsWith('PI')
        ? 'অফিশিয়াল ডিজিটালি স্বাক্ষরিত প্লট ইনফরমেশন (Signed PI)'
        : (String(appliNo).toUpperCase().startsWith('PLM') ? 'অফিশিয়াল ডিজিটালি স্বাক্ষরিত প্লট ম্যাপ (Signed PLM)' : 'অফিশিয়াল ডিজিটালি স্বাক্ষরিত পর্চা (Signed RoR)');
      const applicant = d.applicant_name ? `👤 আবেদনকারী: *${d.applicant_name}*\n` : '';
      const loc = (d.dist_name || d.block_name || d.mouza_name)
        ? `📍 মৌজা: *${d.mouza_name || '-'}* | ব্লক: *${d.block_name || '-'}* | জেলা: *${d.dist_name || '-'}*\n`
        : '';
      const kh = d.khatian_no ? `📜 খতিয়ান নং: *${d.khatian_no}*\n` : ((d.kt_pt1 || d.kt_pt2) ? `📜 খতিয়ান/দাগ: *${d.kt_pt1 || '-'}/${d.kt_pt2 || '-'}*\n` : '');
      const dt = d.appli_date ? `🗓️ আবেদনের তারিখ: *${d.appli_date}*\n` : '';

      const caption = `📄 *বাংলার ভূমি - ${docTitle}*\n━━━━━━━━━━━━━━━━━━━━━\n✅ *স্ট্যাটাস*: সফলভাবে প্রস্তুত ও স্বাক্ষরিত\n📋 আবেদন নম্বর: *${appNo}*\n🔖 URN: *${urn}*\n${applicant}${loc}${kh}${dt}\n🖨️ _অফিশিয়াল ডিজিটালি স্বাক্ষরিত PDF কপি সংযুক্ত করা হলো।_\nPowered by *Avinandan eServices*`;
      const fileName = `${appliNo.toUpperCase()}_Signed.pdf`;
      const jid = formatJid(recipientPhone);

      await baileysService.sendMediaMessage(targetSession, jid, 'document', result.pdfPath, caption, fileName);
      return ApiResponse.success(res, { recipient: jid, fileName, appliNo, sessionId: targetSession }, `হোয়াটসঅ্যাপে সফলভাবে স্বাক্ষরিত পর্চা পাঠানো হয়েছে (+${recipientPhone})!`);
    } catch (err) {
      logger.error(`[BanglarbhumiController sendSignedPdfToWhatsApp Error]: ${err.message}`);
      return ApiResponse.error(res, err.message, 500);
    }
  }

  /**
   * Apply for Signed RoR (Porcha)
   */
  async applyRor(req, res) {
    try {
      let {
        query: rawQuery,
        dcode,
        bcode,
        mcode,
        khatianNo,
        bataKhatianNo,
        firstName,
        lastName,
        guardianType,
        guardianName,
        address1,
        address2,
        pinCode,
        phone,
        mobile,
        customerPhone
      } = req.body;

      let location = null;

      // Support natural query like "pingla jl 236 khatian 200"
      if (rawQuery && (!dcode || !bcode || !mcode || !khatianNo)) {
        const parsed = await banglarbhumiService.parseQueryLocationAndDetails(rawQuery);
        if (parsed && parsed.loc) {
          dcode = dcode || parsed.loc.dcode;
          bcode = bcode || parsed.loc.bcode;
          mcode = mcode || parsed.loc.mcode;
          location = parsed.loc;
        }
        if (parsed && parsed.qNum && !khatianNo) {
          khatianNo = parsed.qNum;
          bataKhatianNo = bataKhatianNo || parsed.bataNum || '';
        }
      }

      if (!khatianNo) {
        return ApiResponse.error(res, 'খতিয়ান নম্বর (Khatian No) আবশ্যক।', 400);
      }
      if (!dcode || !bcode || !mcode) {
        return ApiResponse.error(res, 'জেলা, ব্লক এবং মৌজা নির্ধারণ করা সম্ভব হয়নি। সঠিক লোকেশন দিন।', 400);
      }

      const result = await banglarbhumiRorPiService.applyRor({
        dcode,
        bcode,
        mcode,
        khatianNo,
        bataKhatianNo,
        firstName,
        lastName,
        guardianType,
        guardianName,
        address1,
        address2,
        pinCode,
        phone: phone || mobile || customerPhone,
        location
      });

      if (result.success) {
        return ApiResponse.success(res, result, result.message);
      } else {
        return ApiResponse.error(res, result.message || 'RoR আবেদন ব্যর্থ হয়েছে।', 400, result);
      }
    } catch (err) {
      logger.error(`[BanglarbhumiController applyRor Error]: ${err.message}`);
      return ApiResponse.error(res, err.message, 500);
    }
  }

  /**
   * Apply for Signed PI (Plot Information / দাগের তথ্য)
   */
  async applyPi(req, res) {
    try {
      let {
        query: rawQuery,
        dcode,
        bcode,
        mcode,
        plotNo,
        bataPlotNo,
        firstName,
        lastName,
        guardianType,
        guardianName,
        address1,
        address2,
        pinCode,
        phone,
        mobile,
        customerPhone
      } = req.body;

      let location = null;

      // Support natural query like "pingla jl 15 plot 316"
      if (rawQuery && (!dcode || !bcode || !mcode || !plotNo)) {
        const parsed = await banglarbhumiService.parseQueryLocationAndDetails(rawQuery);
        if (parsed && parsed.loc) {
          dcode = dcode || parsed.loc.dcode;
          bcode = bcode || parsed.loc.bcode;
          mcode = mcode || parsed.loc.mcode;
          location = parsed.loc;
        }
        if (parsed && parsed.qNum && !plotNo) {
          plotNo = parsed.qNum;
          bataPlotNo = bataPlotNo || parsed.bataNum;
        }
      }

      if (!plotNo) {
        return ApiResponse.error(res, 'দাগ নম্বর (Plot No) আবশ্যক।', 400);
      }
      if (!dcode || !bcode || !mcode) {
        return ApiResponse.error(res, 'জেলা, ব্লক এবং মৌজা নির্ধারণ করা সম্ভব হয়নি। সঠিক লোকেশন দিন।', 400);
      }

      const result = await banglarbhumiRorPiService.applyPi({
        dcode,
        bcode,
        mcode,
        plotNo,
        bataPlotNo,
        firstName,
        lastName,
        guardianType,
        guardianName,
        address1,
        address2,
        pinCode,
        phone: phone || mobile || customerPhone,
        location
      });

      if (result.success) {
        return ApiResponse.success(res, result, result.message);
      } else {
        return ApiResponse.error(res, result.message || 'PI আবেদন ব্যর্থ হয়েছে।', 400, result);
      }
    } catch (err) {
      logger.error(`[BanglarbhumiController applyPi Error]: ${err.message}`);
      return ApiResponse.error(res, err.message, 500);
    }
  }

  /**
   * Get List of Tracked RoR / PI / PLM Applications
   */
  async getApplications(req, res) {
    try {
      const { limit = 50, offset = 0, search = '', status = '' } = req.query;
      const data = await banglarbhumiTrackerService.getApplications({ limit, offset, search, status });
      return ApiResponse.success(res, data, 'আবেদন তালিকা সফলভাবে সংগ্রহ করা হয়েছে।');
    } catch (err) {
      logger.error(`[BanglarbhumiController getApplications Error]: ${err.message}`);
      return ApiResponse.error(res, err.message, 500);
    }
  }

  /**
   * Trigger Manual Tracker Status Check Cycle
   */
  async runTrackerCycle(req, res) {
    try {
      const summary = await banglarbhumiTrackerService.checkPendingApplications();
      return ApiResponse.success(res, summary, 'ট্র্যাকার স্ট্যাটাস চেক সম্পন্ন হয়েছে।');
    } catch (err) {
      logger.error(`[BanglarbhumiController runTrackerCycle Error]: ${err.message}`);
      return ApiResponse.error(res, err.message, 500);
    }
  }

  /**
   * Check Single Application Status Now
   */
  async checkSingleApplication(req, res) {
    try {
      const { urn } = req.params;
      const result = await banglarbhumiTrackerService.checkSingleApplication(urn);
      return ApiResponse.success(res, result, result.message);
    } catch (err) {
      logger.error(`[BanglarbhumiController checkSingleApplication Error]: ${err.message}`);
      return ApiResponse.error(res, err.message, 500);
    }
  }

  /**
   * Register a new Application in Tracker manually
   */
  async registerApplication(req, res) {
    try {
      const result = await banglarbhumiTrackerService.registerApplication(req.body);
      if (result.success) {
        return ApiResponse.success(res, result, 'আবেদনটি সফলভাবে ট্র্যাকারে যুক্ত করা হয়েছে।');
      } else {
        return ApiResponse.error(res, result.message || 'যুক্ত করতে ব্যর্থ হয়েছে।', 400);
      }
    } catch (err) {
      logger.error(`[BanglarbhumiController registerApplication Error]: ${err.message}`);
      return ApiResponse.error(res, err.message, 500);
    }
  }

  /**
   * Delete an Application from Tracker
   */
  async deleteApplication(req, res) {
    try {
      const { id } = req.params;
      const ok = await banglarbhumiTrackerService.deleteApplication(id);
      if (ok) {
        return ApiResponse.success(res, { id }, 'আবেদনটি সফলভাবে মুছে ফেলা হয়েছে।');
      } else {
        return ApiResponse.error(res, 'আবেদন মুছতে ব্যর্থ হয়েছে।', 400);
      }
    } catch (err) {
      logger.error(`[BanglarbhumiController deleteApplication Error]: ${err.message}`);
      return ApiResponse.error(res, err.message, 500);
    }
  }
}

module.exports = new BanglarbhumiController();

