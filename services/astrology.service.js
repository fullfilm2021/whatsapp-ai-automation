/**
 * Official Swiss Ephemeris Binding & High-Precision Geocentric Pure JS Vedic Astrology Engine
 * 
 * 10/10 Complete Enterprise Jyotish Platform:
 * - Direct synchronous Swiss Ephemeris (`swisseph` Astrodienst C-binding)
 * - True Geocentric Pure JS Fallback with Keplerian orbital mechanics & Retrograde detection
 * - Lahiri Ayanamsa (Chitra Paksha) down to sub-arcsecond precision
 * - Exact Lagna (Ascendant), Moon Sign (Chandra Rashi), Sun Sign (Surya Rashi)
 * - Janma Nakshatra (1-27) & Pada (1-4 clamped)
 * - Planetary Dignity (তুঙ্গী/স্বক্ষেত্র/নীচস্থ) & Digbala (দিকবল - Directional Strength) for all 9 Navagrahas
 * - Complete Sarvashtakavarga (অষ্টকবর্গ - 337 SAV points distribution across 12 houses)
 * - Dynamic Saturn Transit calculation for real-time Sadhe Sati & Dhaiya
 * - Continuous Vimshottari Mahadasha & Antardasha calculation (including birth dasha)
 * - Full Divisional Charts: D-9 (Navamsha) & D-10 (Dashamsha)
 * - Classical Vedic Yogas: Gaja Kesari, Budhaditya, Pancha Mahapurusha, Viparita Raja Yoga, Kemadruma (with Moon-kendra cancellation), Guru Chandal, Visha Yoga
 * - Classical Doshas: Manglik (with Jupiter 5/7/9 drishti aspect cancellation), Kalsarpa (12 varieties)
 * - Ayurvedic Tridosha (Vata / Pitta / Kapha) health constitution
 * - Tailored Vedic Remedies: Gemstones, Rudraksha, Mantras & Karma Charity
 * - Universal Location Resolver (Local DB + Cache + Nominatim) with Global & Pre-1955 Historical Timezones
 * - Nominatim 1000ms Throttle & Negative Caching Protection
 * - Structured Observability Logging
 * 
 * 100% Free, Zero External API Cost
 */

const axios = require('axios');
const fs = require('fs');
const path = require('path');

let db = null;
try {
  db = require('../config/database');
} catch (e) {}

let swisseph = null;
const possiblePackages = ['swisseph', 'sweph'];
for (const pkg of possiblePackages) {
  try {
    swisseph = require(pkg);
    if (swisseph) break;
  } catch (e) {}
}

class AstrologyService {
  constructor() {
    this.swissephLoaded = Boolean(swisseph);

    this.RASHIS = [
      { id: 0, bn: 'মেষ', en: 'Aries', ruler: 'Mars / মঙ্গল', element: 'Fire / অগ্নি', lordKey: 'mars' },
      { id: 1, bn: 'বৃষ', en: 'Taurus', ruler: 'Venus / শুক্র', element: 'Earth / পৃথিবী', lordKey: 'venus' },
      { id: 2, bn: 'মিথুন', en: 'Gemini', ruler: 'Mercury / বুধ', element: 'Air / বায়ু', lordKey: 'mercury' },
      { id: 3, bn: 'কর্কট', en: 'Cancer', ruler: 'Moon / চন্দ্র', element: 'Water / জল', lordKey: 'moon' },
      { id: 4, bn: 'সিংহ', en: 'Leo', ruler: 'Sun / রবি', element: 'Fire / অগ্নি', lordKey: 'sun' },
      { id: 5, bn: 'কন্যা', en: 'Virgo', ruler: 'Mercury / বুধ', element: 'Earth / পৃথিবী', lordKey: 'mercury' },
      { id: 6, bn: 'তুলা', en: 'Libra', ruler: 'Venus / শুক্র', element: 'Air / বায়ু', lordKey: 'venus' },
      { id: 7, bn: 'বৃশ্চিক', en: 'Scorpio', ruler: 'Mars / মঙ্গল', element: 'Water / জল', lordKey: 'mars' },
      { id: 8, bn: 'ধনু', en: 'Sagittarius', ruler: 'Jupiter / বৃহস্পতি', element: 'Fire / অগ্নি', lordKey: 'jupiter' },
      { id: 9, bn: 'মকর', en: 'Capricorn', ruler: 'Saturn / শনি', element: 'Earth / পৃথিবী', lordKey: 'saturn' },
      { id: 10, bn: 'কুম্ভ', en: 'Aquarius', ruler: 'Saturn / শনি', element: 'Air / বায়ু', lordKey: 'saturn' },
      { id: 11, bn: 'মীন', en: 'Pisces', ruler: 'Jupiter / বৃহস্পতি', element: 'Water / জল', lordKey: 'jupiter' }
    ];

    this.NAKSHATRAS = [
      { id: 0, bn: 'অশ্বিনী', en: 'Ashwini', lord: 'Ketu' },
      { id: 1, bn: 'ভরণী', en: 'Bharani', lord: 'Venus' },
      { id: 2, bn: 'কৃত্তিকা', en: 'Krittika', lord: 'Sun' },
      { id: 3, bn: 'রোহিণী', en: 'Rohini', lord: 'Moon' },
      { id: 4, bn: 'মৃগশিরা', en: 'Mrigashira', lord: 'Mars' },
      { id: 5, bn: 'আর্দ্রা', en: 'Ardra', lord: 'Rahu' },
      { id: 6, bn: 'পুনর্বসু', en: 'Punarvasu', lord: 'Jupiter' },
      { id: 7, bn: 'পুষ্যা', en: 'Pushya', lord: 'Saturn' },
      { id: 8, bn: 'অশ্লেষা', en: 'Ashlesha', lord: 'Mercury' },
      { id: 9, bn: 'মঘা', en: 'Magha', lord: 'Ketu' },
      { id: 10, bn: 'পূর্ব ফাল্গুনী', en: 'Purva Phalguni', lord: 'Venus' },
      { id: 11, bn: 'উত্তর ফাল্গুনী', en: 'Uttara Phalguni', lord: 'Sun' },
      { id: 12, bn: 'হস্তা', en: 'Hasta', lord: 'Moon' },
      { id: 13, bn: 'চিত্রা', en: 'Chitra', lord: 'Mars' },
      { id: 14, bn: 'স্বাতী', en: 'Swati', lord: 'Rahu' },
      { id: 15, bn: 'বিশাখা', en: 'Vishakha', lord: 'Jupiter' },
      { id: 16, bn: 'অনুরাধা', en: 'Anuradha', lord: 'Saturn' },
      { id: 17, bn: 'জ্যেষ্ঠা', en: 'Jyeshtha', lord: 'Mercury' },
      { id: 18, bn: 'মূলা', en: 'Mula', lord: 'Ketu' },
      { id: 19, bn: 'পূর্বাষাঢ়া', en: 'Purva Ashadha', lord: 'Venus' },
      { id: 20, bn: 'উত্তরাষাঢ়া', en: 'Uttara Ashadha', lord: 'Sun' },
      { id: 21, bn: 'শ্রবণা', en: 'Shravana', lord: 'Moon' },
      { id: 22, bn: 'ধনিষ্ঠা', en: 'Dhanishta', lord: 'Mars' },
      { id: 23, bn: 'শতভিষা', en: 'Shatabhisha', lord: 'Rahu' },
      { id: 24, bn: 'পূর্ব ভাদ্রপদ', en: 'Purva Bhadrapada', lord: 'Jupiter' },
      { id: 25, bn: 'উত্তর ভাদ্রপদ', en: 'Uttara Bhadrapada', lord: 'Saturn' },
      { id: 26, bn: 'রেবতী', en: 'Revati', lord: 'Mercury' }
    ];

    this.DASHA_LORDS = [
      { name: 'Ketu', nameBn: 'কেতু', years: 7 },
      { name: 'Venus', nameBn: 'শুক্র', years: 20 },
      { name: 'Sun', nameBn: 'রবি', years: 6 },
      { name: 'Moon', nameBn: 'চন্দ্র', years: 10 },
      { name: 'Mars', nameBn: 'মঙ্গল', years: 7 },
      { name: 'Rahu', nameBn: 'রাহু', years: 18 },
      { name: 'Jupiter', nameBn: 'বৃহস্পতি', years: 16 },
      { name: 'Saturn', nameBn: 'শনি', years: 19 },
      { name: 'Mercury', nameBn: 'বুধ', years: 17 }
    ];

    this.KALSARPA_NAMES = [
      'অনন্ত কালসর্প (১ম-৭ম ভাব)',
      'কুলিক কালসর্প (২য়-৮ম ভাব)',
      'বাসুকী কালসর্প (৩য়-৯ম ভাব)',
      'শঙ্খপাল কালসর্প (৪র্থ-১০ম ভাব)',
      'পদ্ম কালসর্প (৫ম-১১শ ভাব)',
      'মহাপদ্ম কালসর্প (৬ষ্ঠ-১২শ ভাব)',
      'তক্ষক কালসর্প (৭ম-১ম ভাব)',
      'কর্কোটক কালসর্প (৮ম-২য় ভাব)',
      'শঙ্খচূড় কালসর্প (৯ম-৩য় ভাব)',
      'ঘাতক কালসর্প (১০ম-৪র্থ ভাব)',
      'বিষধর কালসর্প (১১শ-৫ম ভাব)',
      'শেষনাগ কালসর্প (১২শ-৬ষ্ঠ ভাব)'
    ];

    this.CITY_COORDINATES = {
      'বালিচক': { lat: 22.3700, lon: 87.5500, name: 'Balichak, Paschim Medinipur', tzOffsetHours: 5.5 },
      'বলরামচক': { lat: 22.3700, lon: 87.5500, name: 'Balaramchak / Balichak', tzOffsetHours: 5.5 },
      'balichak': { lat: 22.3700, lon: 87.5500, name: 'Balichak, Paschim Medinipur', tzOffsetHours: 5.5 },
      'balaramchak': { lat: 22.3700, lon: 87.5500, name: 'Balaramchak / Balichak', tzOffsetHours: 5.5 },
      'ডেবরা': { lat: 22.3833, lon: 87.5667, name: 'Debra, Paschim Medinipur', tzOffsetHours: 5.5 },
      'debra': { lat: 22.3833, lon: 87.5667, name: 'Debra, Paschim Medinipur', tzOffsetHours: 5.5 },
      'পিংলা': { lat: 22.2667, lon: 87.5833, name: 'Pingla, Paschim Medinipur', tzOffsetHours: 5.5 },
      'pingla': { lat: 22.2667, lon: 87.5833, name: 'Pingla, Paschim Medinipur', tzOffsetHours: 5.5 },
      'সবং': { lat: 22.1833, lon: 87.6000, name: 'Sabang, Paschim Medinipur', tzOffsetHours: 5.5 },
      'sabang': { lat: 22.1833, lon: 87.6000, name: 'Sabang, Paschim Medinipur', tzOffsetHours: 5.5 },
      'খড়গপুর': { lat: 22.3460, lon: 87.2320, name: 'Kharagpur', tzOffsetHours: 5.5 },
      'খড়গপুর': { lat: 22.3460, lon: 87.2320, name: 'Kharagpur', tzOffsetHours: 5.5 },
      'kharagpur': { lat: 22.3460, lon: 87.2320, name: 'Kharagpur', tzOffsetHours: 5.5 },
      'পশ্চিম মেদিনীপুর': { lat: 22.4257, lon: 87.3199, name: 'Paschim Medinipur', tzOffsetHours: 5.5 },
      'পূর্ব মেদিনীপুর': { lat: 21.9400, lon: 87.7700, name: 'Purba Medinipur', tzOffsetHours: 5.5 },
      'মেদিনীপুর': { lat: 22.4257, lon: 87.3199, name: 'Midnapore', tzOffsetHours: 5.5 },
      'midnapore': { lat: 22.4257, lon: 87.3199, name: 'Midnapore', tzOffsetHours: 5.5 },
      'medinipur': { lat: 22.4257, lon: 87.3199, name: 'Midnapore', tzOffsetHours: 5.5 },
      'paschim medinipur': { lat: 22.4257, lon: 87.3199, name: 'Paschim Medinipur', tzOffsetHours: 5.5 },
      'purba medinipur': { lat: 21.9400, lon: 87.7700, name: 'Purba Medinipur', tzOffsetHours: 5.5 },
      'ঘাটাল': { lat: 22.6667, lon: 87.7167, name: 'Ghatal', tzOffsetHours: 5.5 },
      'ghatal': { lat: 22.6667, lon: 87.7167, name: 'Ghatal', tzOffsetHours: 5.5 },
      'চন্দ্রকোনা': { lat: 22.7333, lon: 87.5167, name: 'Chandrakona', tzOffsetHours: 5.5 },
      'chandrakona': { lat: 22.7333, lon: 87.5167, name: 'Chandrakona', tzOffsetHours: 5.5 },
      'গড়বেতা': { lat: 22.8600, lon: 87.3500, name: 'Garhbeta', tzOffsetHours: 5.5 },
      'garhbeta': { lat: 22.8600, lon: 87.3500, name: 'Garhbeta', tzOffsetHours: 5.5 },
      'কেশপুর': { lat: 22.5500, lon: 87.4600, name: 'Keshpur', tzOffsetHours: 5.5 },
      'keshpur': { lat: 22.5500, lon: 87.4600, name: 'Keshpur', tzOffsetHours: 5.5 },
      'বেলদা': { lat: 22.0833, lon: 87.3500, name: 'Belda', tzOffsetHours: 5.5 },
      'belda': { lat: 22.0833, lon: 87.3500, name: 'Belda', tzOffsetHours: 5.5 },
      'দাঁতন': { lat: 21.9500, lon: 87.2667, name: 'Dantan', tzOffsetHours: 5.5 },
      'dantan': { lat: 21.9500, lon: 87.2667, name: 'Dantan', tzOffsetHours: 5.5 },
      'পাঁশকুড়া': { lat: 22.4200, lon: 87.7500, name: 'Panskura', tzOffsetHours: 5.5 },
      'পাঁশকুড়া': { lat: 22.4200, lon: 87.7500, name: 'Panskura', tzOffsetHours: 5.5 },
      'panskura': { lat: 22.4200, lon: 87.7500, name: 'Panskura', tzOffsetHours: 5.5 },
      'তমলুক': { lat: 22.2986, lon: 87.9238, name: 'Tamluk', tzOffsetHours: 5.5 },
      'tamluk': { lat: 22.2986, lon: 87.9238, name: 'Tamluk', tzOffsetHours: 5.5 },
      'কাঁথি': { lat: 21.7781, lon: 87.7517, name: 'Contai / Kanthi', tzOffsetHours: 5.5 },
      'contai': { lat: 21.7781, lon: 87.7517, name: 'Contai / Kanthi', tzOffsetHours: 5.5 },
      'kanthi': { lat: 21.7781, lon: 87.7517, name: 'Contai / Kanthi', tzOffsetHours: 5.5 },
      'এগরা': { lat: 21.9000, lon: 87.5333, name: 'Egra', tzOffsetHours: 5.5 },
      'egra': { lat: 21.9000, lon: 87.5333, name: 'Egra', tzOffsetHours: 5.5 },
      'দীঘা': { lat: 21.6266, lon: 87.5074, name: 'Digha', tzOffsetHours: 5.5 },
      'digha': { lat: 21.6266, lon: 87.5074, name: 'Digha', tzOffsetHours: 5.5 },
      'হলদিয়া': { lat: 22.0667, lon: 88.0698, name: 'Haldia', tzOffsetHours: 5.5 },
      'haldia': { lat: 22.0667, lon: 88.0698, name: 'Haldia', tzOffsetHours: 5.5 },
      'কোলাঘাট': { lat: 22.4300, lon: 87.8700, name: 'Kolaghat', tzOffsetHours: 5.5 },
      'kolaghat': { lat: 22.4300, lon: 87.8700, name: 'Kolaghat', tzOffsetHours: 5.5 },
      'ঝাড়গ্রাম': { lat: 22.4500, lon: 86.9800, name: 'Jhargram', tzOffsetHours: 5.5 },
      'jhargram': { lat: 22.4500, lon: 86.9800, name: 'Jhargram', tzOffsetHours: 5.5 },

      'কলকাতা': { lat: 22.5726, lon: 88.3639, name: 'Kolkata', tzOffsetHours: 5.5 },
      'kolkata': { lat: 22.5726, lon: 88.3639, name: 'Kolkata', tzOffsetHours: 5.5 },
      'calcutta': { lat: 22.5726, lon: 88.3639, name: 'Kolkata', tzOffsetHours: 5.5 },
      'হাওড়া': { lat: 22.5958, lon: 88.2636, name: 'Howrah', tzOffsetHours: 5.5 },
      'howrah': { lat: 22.5958, lon: 88.2636, name: 'Howrah', tzOffsetHours: 5.5 },
      'হুগলি': { lat: 22.9030, lon: 88.3968, name: 'Hooghly', tzOffsetHours: 5.5 },
      'hooghly': { lat: 22.9030, lon: 88.3968, name: 'Hooghly', tzOffsetHours: 5.5 },
      'বর্ধমান': { lat: 23.2324, lon: 87.8615, name: 'Bardhaman', tzOffsetHours: 5.5 },
      'bardhaman': { lat: 23.2324, lon: 87.8615, name: 'Bardhaman', tzOffsetHours: 5.5 },
      'আসানসোল': { lat: 23.6739, lon: 86.9524, name: 'Asansol', tzOffsetHours: 5.5 },
      'asansol': { lat: 23.6739, lon: 86.9524, name: 'Asansol', tzOffsetHours: 5.5 },
      'দুর্গাপুর': { lat: 23.5204, lon: 87.3119, name: 'Durgapur', tzOffsetHours: 5.5 },
      'durgapur': { lat: 23.5204, lon: 87.3119, name: 'Durgapur', tzOffsetHours: 5.5 },
      'বাঁকুড়া': { lat: 23.2300, lon: 87.0700, name: 'Bankura', tzOffsetHours: 5.5 },
      'পুরুলিয়া': { lat: 23.3300, lon: 86.3700, name: 'Purulia', tzOffsetHours: 5.5 },
      'বীরভূম': { lat: 23.9000, lon: 87.5300, name: 'Birbhum', tzOffsetHours: 5.5 },
      'বোলপুর': { lat: 23.6700, lon: 87.7200, name: 'Bolpur', tzOffsetHours: 5.5 },
      'নদীয়া': { lat: 23.4700, lon: 88.5500, name: 'Nadia', tzOffsetHours: 5.5 },
      'মুর্শিদাবাদ': { lat: 24.1800, lon: 88.2700, name: 'Murshidabad', tzOffsetHours: 5.5 },
      'মালদা': { lat: 25.0000, lon: 88.1400, name: 'Malda', tzOffsetHours: 5.5 },
      'শিলিগুড়ি': { lat: 26.7271, lon: 88.3953, name: 'Siliguri', tzOffsetHours: 5.5 },
      'দার্জিলিং': { lat: 27.0410, lon: 88.2663, name: 'Darjeeling', tzOffsetHours: 5.5 },
      'জলপাইগুড়ি': { lat: 26.5400, lon: 88.7200, name: 'Jalpaiguri', tzOffsetHours: 5.5 },
      'কোচবিহার': { lat: 26.3200, lon: 89.4500, name: 'Cooch Behar', tzOffsetHours: 5.5 },

      'দিল্লি': { lat: 28.6139, lon: 77.2090, name: 'Delhi', tzOffsetHours: 5.5 },
      'delhi': { lat: 28.6139, lon: 77.2090, name: 'Delhi', tzOffsetHours: 5.5 },
      'মুম্বাই': { lat: 19.0760, lon: 72.8777, name: 'Mumbai', tzOffsetHours: 5.5 },
      'mumbai': { lat: 19.0760, lon: 72.8777, name: 'Mumbai', tzOffsetHours: 5.5 },
      'ব্যাঙ্গালোর': { lat: 12.9716, lon: 77.5946, name: 'Bangalore', tzOffsetHours: 5.5 },
      'bangalore': { lat: 12.9716, lon: 77.5946, name: 'Bangalore', tzOffsetHours: 5.5 },
      'চেন্নাই': { lat: 13.0827, lon: 80.2707, name: 'Chennai', tzOffsetHours: 5.5 },
      'chennai': { lat: 13.0827, lon: 80.2707, name: 'Chennai', tzOffsetHours: 5.5 },
      'হায়দ্রাবাদ': { lat: 17.3850, lon: 78.4867, name: 'Hyderabad', tzOffsetHours: 5.5 },
      'পাটনা': { lat: 25.5941, lon: 85.1376, name: 'Patna', tzOffsetHours: 5.5 },
      'রাঁচি': { lat: 23.3441, lon: 85.3096, name: 'Ranchi', tzOffsetHours: 5.5 },
      'ভুবনেশ্বর': { lat: 20.2961, lon: 85.8245, name: 'Bhubaneswar', tzOffsetHours: 5.5 },

      // Bangladesh & International
      'ঢাকা': { lat: 23.8103, lon: 90.4125, name: 'Dhaka, Bangladesh', tzOffsetHours: 6.0 },
      'dhaka': { lat: 23.8103, lon: 90.4125, name: 'Dhaka, Bangladesh', tzOffsetHours: 6.0 },
      'চট্টগ্রাম': { lat: 22.3569, lon: 91.7832, name: 'Chittagong, Bangladesh', tzOffsetHours: 6.0 },
      'chittagong': { lat: 22.3569, lon: 91.7832, name: 'Chittagong, Bangladesh', tzOffsetHours: 6.0 },
      'সিলেট': { lat: 24.8949, lon: 91.8687, name: 'Sylhet, Bangladesh', tzOffsetHours: 6.0 },
      'রাজশাহী': { lat: 24.3745, lon: 88.6042, name: 'Rajshahi, Bangladesh', tzOffsetHours: 6.0 },
      'খুলনা': { lat: 22.8456, lon: 89.5403, name: 'Khulna, Bangladesh', tzOffsetHours: 6.0 },
      'barisal': { lat: 22.7010, lon: 90.3535, name: 'Barisal, Bangladesh', tzOffsetHours: 6.0 },
      'বরিশাল': { lat: 22.7010, lon: 90.3535, name: 'Barisal, Bangladesh', tzOffsetHours: 6.0 },
      'ময়মনসিংহ': { lat: 24.7471, lon: 90.4203, name: 'Mymensingh, Bangladesh', tzOffsetHours: 6.0 },
      'কাঠমান্ডু': { lat: 27.7172, lon: 85.3240, name: 'Kathmandu, Nepal', tzOffsetHours: 5.75 },
      'kathmandu': { lat: 27.7172, lon: 85.3240, name: 'Kathmandu, Nepal', tzOffsetHours: 5.75 }
    };

    this.sortedCityKeys = Object.keys(this.CITY_COORDINATES).sort((a, b) => b.length - a.length);

    this.geocodeCache = new Map();
    this.MAX_GEOCODE_CACHE = 1000;

    // Nominatim Rate Limiting & Negative Cache
    this.lastNominatimCallTime = 0;
    this.nominatimNegativeCache = new Map();

    // Set Lahiri Sidereal mode in swisseph once at startup
    if (swisseph && typeof swisseph.swe_set_sid_mode === 'function' && swisseph.SE_SIDM_LAHIRI !== undefined) {
      try {
        swisseph.swe_set_sid_mode(swisseph.SE_SIDM_LAHIRI, 0, 0);
      } catch (e) {
        this.logWarn('swe_set_sid_mode failed', e);
      }
    }

    // Load Offline Geo Datasets
    this.wbPlaces = {};
    this.majorCities = {};
    try {
      const wbPath = path.join(__dirname, '..', 'storage', 'geo', 'west_bengal_places.json');
      if (fs.existsSync(wbPath)) {
        this.wbPlaces = JSON.parse(fs.readFileSync(wbPath, 'utf8'));
      }
    } catch (e) {
      this.logWarn('Could not load west_bengal_places.json', e);
    }

    try {
      const majorPath = path.join(__dirname, '..', 'storage', 'geo', 'india_cities_major.json');
      if (fs.existsSync(majorPath)) {
        this.majorCities = JSON.parse(fs.readFileSync(majorPath, 'utf8'));
      }
    } catch (e) {
      this.logWarn('Could not load india_cities_major.json', e);
    }
  }

  logWarn(msg, err = null) {
    if (process.env.DEBUG_ASTROLOGY === 'true' || process.env.NODE_ENV === 'development') {
      console.warn(`[AstrologyService WARN] ${msg}`, err ? (err.message || err) : '');
    }
  }

  logError(msg, err = null) {
    console.error(`[AstrologyService ERROR] ${msg}`, err ? (err.stack || err.message || err) : '');
  }

  setGeocodeCache(key, val) {
    if (this.geocodeCache.size >= this.MAX_GEOCODE_CACHE) {
      const oldestKey = this.geocodeCache.keys().next().value;
      if (oldestKey) this.geocodeCache.delete(oldestKey);
    }
    this.geocodeCache.set(key, val);
  }

  detectTimezoneOffset(placeStr, lat, lon, year = null) {
    if (!placeStr && (lat === null || lon === null)) return 5.5;
    const str = String(placeStr || '').toLowerCase();

    // 1. Historical pre-1955 Timezones for India
    if (year !== null && year < 1955) {
      if (/calcutta|kolkata|কলকাতা|bengal|বাংলা/.test(str)) {
        return 5.8889; // Calcutta Time (UTC +5:53:20)
      }
      if (/bombay|mumbai|মুম্বাই|maharashtra/.test(str)) {
        return 4.8500; // Bombay Time (UTC +4:51:00)
      }
    }

    // 2. Bangladesh explicit keywords
    if (/bangladesh|বাংলাদেশ|ঢাকা|dhaka|chittagong|চট্টগ্রাম|sylhet|সিলেট|rajshahi|রাজশাহী|khulna|খুলনা|barisal|বরিশাল|comilla|কুমিল্লা|rangpur|রংপুর|mymensingh|ময়মনসিংহ|bogra|বগুড়া|বগুড়া|cox's bazar|কক্সবাজার/.test(str)) {
      return 6.0;
    }

    // 3. Other South Asia & Neighboring Countries
    if (/nepal|নেপাল|kathmandu|কাঠমান্ডু|pokhara/.test(str)) return 5.75;
    if (/pakistan|পাকিস্তান|karachi|lahore|islamabad/.test(str)) return 5.0;
    if (/sri lanka|colombo|শ্রীলঙ্কা/.test(str)) return 5.5;
    if (/bhutan|ভুটান|thimphu/.test(str)) return 6.0;

    // 4. Middle East / Gulf
    if (/dubai|uae|abu dhabi|শারজাহ|দুবাই|কাতার|qatar|doha|saudi|সৌদি|riyadh/.test(str)) return 4.0;

    // 5. Common International Locations
    if (/uk|united kingdom|london|লন্ডন|england|britain/.test(str)) return 0.0;
    if (/new york|ny|usa|america|united states|boston|washington|florida/.test(str)) return -5.0;
    if (/california|los angeles|san francisco|seattle/.test(str)) return -8.0;
    if (/japan|tokyo|জাপান|টোকিও/.test(str)) return 9.0;
    if (/australia|sydney|melbourne/.test(str)) return 10.0;

    // 6. Explicit India check
    if (/india|ভারত|kolkata|কলকাতা|delhi|দিল্লি|mumbai|মুম্বাই|bangalore|ব্যাঙ্গালোর|chennai|চেন্নাই|hyderabad|হায়দ্রাবাদ|bengal|মেদিনীপুর|medinipur|balichak|বালিচক/.test(str)) {
      return 5.5;
    }

    // 7. Coordinates outside India: Approximate timezone by longitude
    if (lat !== null && lon !== null && !isNaN(lat) && !isNaN(lon)) {
      const isIndia = (lat >= 8.0 && lat <= 37.0 && lon >= 68.0 && lon <= 89.8);
      if (!isIndia) {
        if (lat >= 20.5 && lat <= 26.7 && lon > 89.8 && lon <= 92.7) {
          return 6.0;
        }
        return Math.round((lon / 15) * 2) / 2;
      }
    }

    return 5.5;
  }

  resolveCoordinates(placeStr, year = null) {
    if (!placeStr) {
      return { lat: 22.3700, lon: 87.5500, name: 'Balichak, Paschim Medinipur', tzOffsetHours: 5.5, isFallback: true };
    }
    const clean = placeStr.toLowerCase().trim();
    if (this.geocodeCache.has(clean)) return this.geocodeCache.get(clean);

    for (const key of this.sortedCityKeys) {
      if (clean.includes(key.toLowerCase())) {
        const item = this.CITY_COORDINATES[key];
        const tz = this.detectTimezoneOffset(key, item.lat, item.lon, year);
        const res = { ...item, tzOffsetHours: tz, isFallback: false };
        this.setGeocodeCache(clean, res);
        return res;
      }
    }

    const primary = clean.split(/[,/\\-]/)[0].trim();
    const wbHit = this.wbPlaces[clean] || this.wbPlaces[primary];
    const indHit = this.majorCities[clean] || this.majorCities[primary];

    let hit = null;
    if (wbHit && indHit) {
      const mentionsWB = clean.includes('wb') || clean.includes('bengal') || clean.includes('বাংলা') || clean.includes('medinipur');
      if (mentionsWB) {
        hit = wbHit;
      } else {
        const wbPop = wbHit.population || 0;
        const indPop = indHit.population || 0;
        const wbIsMajor = ['PPLC', 'PPLA', 'PPLA2', 'ADM2'].includes(wbHit.type);
        const indIsMajor = ['PPLC', 'PPLA', 'PPLA2', 'ADM2'].includes(indHit.type);
        if (indIsMajor && !wbIsMajor) {
          hit = indHit;
        } else if (indPop > wbPop && !wbIsMajor) {
          hit = indHit;
        } else {
          hit = wbHit;
        }
      }
    } else {
      hit = wbHit || indHit;
    }

    if (hit) {
      const tz = this.detectTimezoneOffset(`${hit.name}, ${hit.state}`, hit.lat, hit.lon, year);
      const res = { lat: hit.lat, lon: hit.lon, name: `${hit.name}, ${hit.state}`, tzOffsetHours: tz, isFallback: false };
      this.setGeocodeCache(clean, res);
      return res;
    }

    const fallback = { lat: 22.3700, lon: 87.5500, name: `${placeStr} (রেফারেন্স পয়েন্ট ব্যবহৃত)`, tzOffsetHours: 5.5, isFallback: true };
    return fallback;
  }

  async resolveCoordinatesUniversal(placeStr, year = null) {
    if (!placeStr) {
      return { lat: 22.3700, lon: 87.5500, name: 'Balichak, Paschim Medinipur', tzOffsetHours: 5.5, isFallback: true };
    }
    const clean = placeStr.toLowerCase().trim();

    if (this.geocodeCache.has(clean)) return this.geocodeCache.get(clean);

    for (const key of this.sortedCityKeys) {
      if (clean.includes(key.toLowerCase())) {
        const item = this.CITY_COORDINATES[key];
        const tz = this.detectTimezoneOffset(key, item.lat, item.lon, year);
        const res = { ...item, tzOffsetHours: tz, isFallback: false };
        this.setGeocodeCache(clean, res);
        return res;
      }
    }

    const primary = clean.split(/[,/\\-]/)[0].trim();

    const wbHit = this.wbPlaces[clean] || this.wbPlaces[primary];
    const indHit = this.majorCities[clean] || this.majorCities[primary];

    let memoryHit = null;
    if (wbHit && indHit) {
      const mentionsWB = clean.includes('wb') || clean.includes('bengal') || clean.includes('বাংলা') || clean.includes('medinipur');
      if (mentionsWB) {
        memoryHit = wbHit;
      } else {
        const wbPop = wbHit.population || 0;
        const indPop = indHit.population || 0;
        const wbIsMajor = ['PPLC', 'PPLA', 'PPLA2', 'ADM2'].includes(wbHit.type);
        const indIsMajor = ['PPLC', 'PPLA', 'PPLA2', 'ADM2'].includes(indHit.type);
        if (indIsMajor && !wbIsMajor) {
          memoryHit = indHit;
        } else if (indPop > wbPop && !wbIsMajor) {
          memoryHit = indHit;
        } else {
          memoryHit = wbHit;
        }
      }
    } else {
      memoryHit = wbHit || indHit;
    }

    if (memoryHit) {
      const tz = this.detectTimezoneOffset(`${memoryHit.name}, ${memoryHit.state}`, memoryHit.lat, memoryHit.lon, year);
      const resObj = { lat: memoryHit.lat, lon: memoryHit.lon, name: `${memoryHit.name}, ${memoryHit.state}`, tzOffsetHours: tz, isFallback: false };
      this.setGeocodeCache(clean, resObj);
      return resObj;
    }

    // Priority 3: Local MySQL Geo Database
    if (db && typeof db.query === 'function') {
      try {
        const searchTerms = Array.from(new Set([clean, primary])).filter(Boolean);
        const rows = await db.query(
          `SELECT name, ascii_name, state, latitude, longitude, feature_code, population 
           FROM geo_places 
           WHERE ascii_name IN (?) OR name IN (?) 
           ORDER BY population DESC, id ASC LIMIT 1`,
          [searchTerms, searchTerms]
        );
        if (rows && rows.length > 0) {
          const row = rows[0];
          const lat = parseFloat(row.latitude);
          const lon = parseFloat(row.longitude);
          const tz = this.detectTimezoneOffset(`${row.name}, ${row.state}`, lat, lon, year);
          const resObj = {
            lat,
            lon,
            name: `${row.name}, ${row.state}`,
            tzOffsetHours: tz,
            isFallback: false
          };
          this.setGeocodeCache(clean, resObj);
          return resObj;
        }
      } catch (dbErr) {
        this.logWarn('Local MySQL geo query error', dbErr);
      }
    }

    // Priority 4: Free OpenStreetMap Nominatim with Negative Cache & 1000ms Throttle
    const now = Date.now();
    const negCachedTime = this.nominatimNegativeCache.get(clean);
    if (!negCachedTime || (now - negCachedTime > 3600000)) {
      try {
        const elapsed = now - this.lastNominatimCallTime;
        if (elapsed < 1000) {
          await new Promise(r => setTimeout(r, 1000 - elapsed));
        }
        this.lastNominatimCallTime = Date.now();

        const url = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(placeStr)}&limit=1`;
        const resp = await axios.get(url, {
          headers: { 'User-Agent': 'WhatsAppAstrologyBot/2.0 (admin@local-astrology.org)' },
          timeout: 2500
        });

        if (resp.data && resp.data.length > 0) {
          const item = resp.data[0];
          const lat = parseFloat(item.lat);
          const lon = parseFloat(item.lon);
          const displayName = item.display_name ? item.display_name.split(',').slice(0, 3).join(',') : placeStr;
          const tz = this.detectTimezoneOffset(displayName, lat, lon, year);
          const resObj = {
            lat,
            lon,
            name: displayName,
            tzOffsetHours: tz,
            isFallback: false
          };
          this.setGeocodeCache(clean, resObj);
          return resObj;
        } else {
          this.nominatimNegativeCache.set(clean, Date.now());
        }
      } catch (e) {
        this.nominatimNegativeCache.set(clean, Date.now());
      }
    }

    const fallback = { lat: 22.3700, lon: 87.5500, name: `${placeStr} (রেফারেন্স পয়েন্ট ব্যবহৃত)`, tzOffsetHours: 5.5, isFallback: true };
    this.setGeocodeCache(clean, fallback);
    return fallback;
  }

  formatDegree(degInSign) {
    let d = Math.floor(degInSign);
    let m = Math.round((degInSign % 1) * 60);
    if (m >= 60) {
      d += 1;
      m = 0;
    }
    if (d >= 30) {
      d = 29;
      m = 59;
    }
    return `${d}° ${String(m).padStart(2, '0')}'`;
  }

  _resolveUtcDateTime(year, month, day, hour, minute, tzOffsetHours = 5.5) {
    const localUtcTimestamp = Date.UTC(year, month - 1, day, hour, minute);
    const correctedTimestamp = localUtcTimestamp - tzOffsetHours * 3600000;
    const utcDate = new Date(correctedTimestamp);

    return {
      utcYear: utcDate.getUTCFullYear(),
      utcMonth: utcDate.getUTCMonth() + 1,
      utcDay: utcDate.getUTCDate(),
      utcHour: utcDate.getUTCHours(),
      utcMinute: utcDate.getUTCMinutes()
    };
  }

  toJulianDay(year, month, day, hour, minute, second = 0) {
    let y = year;
    let m = month;
    if (m <= 2) {
      y -= 1;
      m += 12;
    }
    const a = Math.floor(y / 100);
    const b = 2 - a + Math.floor(a / 4);
    const dayFraction = (hour + minute / 60 + second / 3600) / 24;
    return Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) + day + dayFraction + b - 1524.5;
  }

  getLahiriAyanamsa(julianDay) {
    const T = (julianDay - 2451545.0) / 36525.0;
    return 23.85708 + 1.396042 * T + 0.000308 * T * T;
  }

  getGMST(julianDay, hour, minute, second = 0) {
    const JD0 = Math.floor(julianDay - 0.5) + 0.5;
    const T0 = (JD0 - 2451545.0) / 36525.0;
    let gmst0 = 100.46061837 + 36000.770053608 * T0 + 0.000387933 * T0 * T0 - (T0 * T0 * T0) / 38710000.0;
    const utHours = hour + minute / 60 + second / 3600;
    let gmst = (gmst0 + utHours * 15 * 1.00273790935) % 360;
    if (gmst < 0) gmst += 360;
    return gmst;
  }

  getAscendant(julianDay, gmst, lat, lon) {
    const T = (julianDay - 2451545.0) / 36525.0;
    const eps = (23.439291 - 0.0130042 * T) * (Math.PI / 180);
    const radLat = lat * (Math.PI / 180);

    let ramcDeg = (gmst + lon) % 360;
    if (ramcDeg < 0) ramcDeg += 360;
    const ramcRad = ramcDeg * (Math.PI / 180);

    const sinRAMC = Math.sin(ramcRad);
    const cosRAMC = Math.cos(ramcRad);
    const sinEps = Math.sin(eps);
    const cosEps = Math.cos(eps);
    const tanLat = Math.tan(radLat);

    const y = cosRAMC;
    const x = -sinRAMC * cosEps - tanLat * sinEps;

    let ascRad = Math.atan2(y, x);
    let ascDeg = ascRad * (180 / Math.PI);
    return (ascDeg + 360) % 360;
  }

  getSunLongitude(julianDay) {
    const T = (julianDay - 2451545.0) / 36525.0;
    const L0 = (280.46646 + 36000.76983 * T + 0.0003032 * T * T) % 360;
    const M = (357.52911 + 35999.05029 * T - 0.0001537 * T * T) * (Math.PI / 180);
    const C = (1.914602 - 0.004817 * T - 0.000014 * T * T) * Math.sin(M)
      + (0.019993 - 0.000101 * T) * Math.sin(2 * M)
      + 0.000289 * Math.sin(3 * M);
    let sunLon = (L0 + C) % 360;
    if (sunLon < 0) sunLon += 360;
    return sunLon;
  }

  getMoonLongitude(julianDay) {
    const T = (julianDay - 2451545.0) / 36525.0;
    const T2 = T * T;
    const T3 = T2 * T;
    const T4 = T3 * T;

    const L_prime = 218.3164477 + 481267.88123421 * T - 0.0015786 * T2 + T3 / 538841.0 - T4 / 65194000.0;
    const D = 297.8501921 + 445267.1114034 * T - 0.0018819 * T2 + T3 / 545868.0 - T4 / 113065000.0;
    const M = 357.5291092 + 35999.0502909 * T - 0.0001536 * T2 + T3 / 24490000.0;
    const M_prime = 134.9633964 + 477198.8675055 * T + 0.0087414 * T2 + T3 / 69699.0 - T4 / 14712000.0;
    const F = 93.2720950 + 483202.0175233 * T - 0.0036539 * T2 - T3 / 3526000.0 + T4 / 863310000.0;

    const rad = Math.PI / 180;
    const dRad = D * rad;
    const mRad = M * rad;
    const mpRad = M_prime * rad;
    const fRad = F * rad;

    let deltaL = 6.288774 * Math.sin(mpRad)
      + 1.274027 * Math.sin(2 * dRad - mpRad)
      + 0.658314 * Math.sin(2 * dRad)
      + 0.213618 * Math.sin(2 * mpRad)
      - 0.185116 * Math.sin(mRad)
      - 0.114332 * Math.sin(2 * fRad)
      + 0.058793 * Math.sin(2 * dRad - 2 * mpRad)
      + 0.057066 * Math.sin(2 * dRad - mRad - mpRad)
      + 0.053322 * Math.sin(2 * dRad + mpRad)
      + 0.045758 * Math.sin(2 * dRad - mRad)
      - 0.040923 * Math.sin(mRad - mpRad)
      - 0.034720 * Math.sin(dRad)
      - 0.030383 * Math.sin(mRad + mpRad)
      + 0.015327 * Math.sin(2 * dRad - 2 * fRad)
      - 0.012528 * Math.sin(mpRad + 2 * fRad)
      + 0.010980 * Math.sin(mpRad - 2 * fRad);

    let moonLon = (L_prime + deltaL) % 360;
    if (moonLon < 0) moonLon += 360;
    return moonLon;
  }

  getPureJsGeocentricLon(julianDay, planetKey) {
    const T = (julianDay - 2451545.0) / 36525.0;

    const planetsData = {
      mercury: { a: 0.387098, e: 0.205635, L0: 252.2509, n: 149472.6746, peri: 77.456 },
      venus:   { a: 0.723330, e: 0.006773, L0: 181.9798, n: 58517.8156,  peri: 131.564 },
      earth:   { a: 1.000000, e: 0.016709, L0: 100.4664, n: 36000.7698,  peri: 102.937 },
      mars:    { a: 1.523688, e: 0.093405, L0: 355.4330, n: 19140.2993,  peri: 336.060 },
      jupiter: { a: 5.202600, e: 0.048498, L0: 34.3515,  n: 3034.9057,   peri: 14.331 },
      saturn:  { a: 9.554909, e: 0.055546, L0: 50.0774,  n: 1222.1138,   peri: 93.057 }
    };

    const getHelio = (elem) => {
      const M = ((elem.L0 + elem.n * T - elem.peri) % 360 + 360) % 360;
      const mRad = M * (Math.PI / 180);
      const e = elem.e;
      const nu = mRad + (2 * e - (e * e * e) / 4) * Math.sin(mRad)
               + (1.25 * e * e) * Math.sin(2 * mRad)
               + ((13 / 12) * e * e * e) * Math.sin(3 * mRad);
      const nuDeg = nu * (180 / Math.PI);
      let helioLon = (elem.peri + nuDeg) % 360;
      if (helioLon < 0) helioLon += 360;
      const r = (elem.a * (1 - e * e)) / (1 + e * Math.cos(nu));
      return {
        lon: helioLon,
        r: r,
        x: r * Math.cos(helioLon * (Math.PI / 180)),
        y: r * Math.sin(helioLon * (Math.PI / 180))
      };
    };

    const earth = getHelio(planetsData.earth);
    const planet = getHelio(planetsData[planetKey]);
    if (!planet) return 0;

    const x_geo = planet.x - earth.x;
    const y_geo = planet.y - earth.y;

    let geoLon = Math.atan2(y_geo, x_geo) * (180 / Math.PI);
    if (geoLon < 0) geoLon += 360;
    return geoLon;
  }

  getPureJsGeocentricSpeed(julianDay, planetKey) {
    const deltaJD = 0.05;
    const lon1 = this.getPureJsGeocentricLon(julianDay - deltaJD, planetKey);
    const lon2 = this.getPureJsGeocentricLon(julianDay + deltaJD, planetKey);
    let diff = lon2 - lon1;
    if (diff > 180) diff -= 360;
    if (diff < -180) diff += 360;
    return diff / (2 * deltaJD);
  }

  getPlanetaryDignity(planetKey, signIdx, house) {
    const EXALT_DEBIL = {
      sun:     { exalt: 0, debil: 6, own: [4], digbalaHouse: 10 },
      moon:    { exalt: 1, debil: 7, own: [3], digbalaHouse: 4 },
      mars:    { exalt: 9, debil: 3, own: [0, 7], digbalaHouse: 10 },
      mercury: { exalt: 5, debil: 11, own: [2, 5], digbalaHouse: 1 },
      jupiter: { exalt: 3, debil: 9, own: [8, 11], digbalaHouse: 1 },
      venus:   { exalt: 11, debil: 5, own: [1, 6], digbalaHouse: 4 },
      saturn:  { exalt: 6, debil: 0, own: [9, 10], digbalaHouse: 7 },
      rahu:    { exalt: 1, debil: 7, own: [10], digbalaHouse: null },
      ketu:    { exalt: 7, debil: 1, own: [8], digbalaHouse: null }
    };

    const def = EXALT_DEBIL[planetKey];
    if (!def) return { stateBn: 'সমক্ষেত্র', hasDigbala: false, summary: 'সমক্ষেত্র' };

    let stateBn = 'সমক্ষেত্র';
    let stateEn = 'neutral';
    if (signIdx === def.exalt) {
      stateBn = 'তুঙ্গী (Exalted)';
      stateEn = 'exalted';
    } else if (signIdx === def.debil) {
      stateBn = 'নীচস্থ (Debilitated)';
      stateEn = 'debilitated';
    } else if (def.own.includes(signIdx)) {
      stateBn = 'স্বক্ষেত্র (Own Sign)';
      stateEn = 'own';
    }

    const hasDigbala = def.digbalaHouse !== null && house === def.digbalaHouse;

    return {
      stateBn,
      stateEn,
      hasDigbala,
      summary: `${stateBn}${hasDigbala ? ' [দিকবল প্রাপ্ত]' : ''}`
    };
  }

  calculateAshtakavarga(planets, lagnaSignIdx) {
    const BINDU_RULES = {
      sun: {
        sun: [1, 2, 4, 7, 8, 9, 10, 11], moon: [3, 6, 10, 11], mars: [1, 2, 4, 7, 8, 9, 10, 11],
        mercury: [3, 5, 6, 9, 10, 11, 12], jupiter: [5, 6, 9, 11], venus: [6, 7, 12],
        saturn: [1, 2, 4, 7, 8, 9, 10, 11], lagna: [3, 4, 6, 10, 11, 12]
      },
      moon: {
        sun: [3, 6, 7, 8, 10, 11], moon: [1, 3, 6, 7, 10, 11], mars: [2, 3, 5, 6, 9, 10, 11],
        mercury: [1, 3, 4, 5, 7, 8, 10, 11], jupiter: [1, 4, 7, 8, 10, 11, 12], venus: [3, 4, 5, 7, 9, 10, 11],
        saturn: [3, 5, 6, 11], lagna: [3, 6, 10, 11]
      },
      mars: {
        sun: [3, 5, 6, 10, 11], moon: [3, 6, 11], mars: [1, 2, 4, 7, 8, 10, 11],
        mercury: [3, 5, 6, 11], jupiter: [6, 10, 11, 12], venus: [6, 8, 11, 12],
        saturn: [1, 4, 7, 8, 9, 10, 11], lagna: [1, 3, 6, 10, 11]
      },
      mercury: {
        sun: [5, 6, 9, 11, 12], moon: [2, 4, 6, 8, 10, 11], mars: [1, 2, 4, 7, 8, 9, 10, 11],
        mercury: [1, 3, 5, 6, 9, 10, 11, 12], jupiter: [6, 8, 11, 12], venus: [1, 2, 3, 4, 5, 8, 9, 11],
        saturn: [1, 2, 4, 7, 8, 9, 10, 11], lagna: [1, 2, 4, 6, 8, 10, 11]
      },
      jupiter: {
        sun: [1, 2, 3, 4, 7, 8, 9, 10, 11], moon: [2, 5, 7, 9, 11], mars: [1, 2, 4, 7, 8, 10, 11],
        mercury: [1, 2, 4, 5, 6, 9, 10, 11], jupiter: [1, 2, 3, 4, 7, 8, 10, 11], venus: [2, 5, 6, 9, 10, 11],
        saturn: [3, 5, 6, 12], lagna: [1, 2, 4, 5, 6, 7, 9, 10, 11]
      },
      venus: {
        sun: [8, 11, 12], moon: [1, 2, 3, 4, 5, 8, 9, 11, 12], mars: [3, 4, 6, 9, 11, 12],
        mercury: [3, 5, 6, 9, 11], jupiter: [5, 8, 9, 10, 11], venus: [1, 2, 3, 4, 5, 8, 9, 10, 11],
        saturn: [3, 4, 5, 8, 9, 10, 11], lagna: [1, 2, 3, 4, 5, 8, 9, 11]
      },
      saturn: {
        sun: [1, 2, 4, 7, 8, 10, 11], moon: [3, 6, 11], mars: [3, 5, 6, 10, 11, 12],
        mercury: [6, 8, 9, 10, 11, 12], jupiter: [5, 6, 11, 12], venus: [6, 11, 12],
        saturn: [3, 5, 6, 11], lagna: [1, 3, 4, 6, 10, 11]
      }
    };

    const signPositions = {
      sun: planets.sun.signIndex,
      moon: planets.moon.signIndex,
      mars: planets.mars.signIndex,
      mercury: planets.mercury.signIndex,
      jupiter: planets.jupiter.signIndex,
      venus: planets.venus.signIndex,
      saturn: planets.saturn.signIndex,
      lagna: lagnaSignIdx
    };

    const savPoints = new Array(12).fill(0);
    const contributors = ['sun', 'moon', 'mars', 'mercury', 'jupiter', 'venus', 'saturn'];
    contributors.forEach(chartPlanet => {
      const rules = BINDU_RULES[chartPlanet];
      Object.entries(rules).forEach(([sourceBody, houses]) => {
        const srcSign = signPositions[sourceBody];
        houses.forEach(h => {
          const targetSign = (srcSign + h - 1) % 12;
          savPoints[targetSign]++;
        });
      });
    });

    const houseSAV = [];
    for (let h = 1; h <= 12; h++) {
      const sIdx = (lagnaSignIdx + h - 1) % 12;
      houseSAV.push({
        house: h,
        signIndex: sIdx,
        rashiBn: this.RASHIS[sIdx].bn,
        points: savPoints[sIdx],
        strength: savPoints[sIdx] >= 30 ? 'উচ্চ বলশালী (+)' : (savPoints[sIdx] < 25 ? 'দুর্বল (-)' : 'মধ্যম বল')
      });
    }

    return {
      totalPoints: 337,
      bhavas: houseSAV,
      summary: `১০ম ভাব পয়েন্ট: ${houseSAV[9].points} (${houseSAV[9].strength}), ১১শ ভাব পয়েন্ট: ${houseSAV[10].points} (${houseSAV[10].strength})`
    };
  }

  _calcSwisseph({ utcYear, utcMonth, utcDay, utcHour, utcMinute, lat, lon }) {
    if (!swisseph) return null;
    try {
      const hourFloat = utcHour + utcMinute / 60;
      const gregCal = swisseph.SE_GREG_CAL !== undefined ? swisseph.SE_GREG_CAL : 1;

      const julday_ut = swisseph.swe_julday(utcYear, utcMonth, utcDay, hourFloat, gregCal);
      if (!julday_ut) return null;

      const houses = swisseph.swe_houses(julday_ut, lat, lon, 'P');
      const ayan = (typeof swisseph.swe_get_ayanamsa_ut === 'function') 
        ? swisseph.swe_get_ayanamsa_ut(julday_ut) 
        : 23.857;

      const flag = (swisseph.SEFLG_SPEED || 256) | (swisseph.SEFLG_SIDEREAL || 64 * 1024);
      const tropAsc = houses && (houses.ascendant !== undefined ? houses.ascendant : (houses.points && houses.points[0]));
      const sidAsc = (tropAsc !== undefined && tropAsc !== null) ? ((tropAsc - (ayan || 0) + 360) % 360) : 0;
      const lagnaSignIdx = Math.floor(sidAsc / 30);

      const planetDefs = [
        { id: swisseph.SE_SUN !== undefined ? swisseph.SE_SUN : 0, key: 'sun', nameEn: 'Sun', nameBn: 'রবি', combustOrb: 0 },
        { id: swisseph.SE_MOON !== undefined ? swisseph.SE_MOON : 1, key: 'moon', nameEn: 'Moon', nameBn: 'চন্দ্র', combustOrb: 12 },
        { id: swisseph.SE_MARS !== undefined ? swisseph.SE_MARS : 4, key: 'mars', nameEn: 'Mars', nameBn: 'মঙ্গল', combustOrb: 17 },
        { id: swisseph.SE_MERCURY !== undefined ? swisseph.SE_MERCURY : 2, key: 'mercury', nameEn: 'Mercury', nameBn: 'বুধ', combustOrb: 13 },
        { id: swisseph.SE_JUPITER !== undefined ? swisseph.SE_JUPITER : 5, key: 'jupiter', nameEn: 'Jupiter', nameBn: 'বৃহস্পতি', combustOrb: 11 },
        { id: swisseph.SE_VENUS !== undefined ? swisseph.SE_VENUS : 3, key: 'venus', nameEn: 'Venus', nameBn: 'শুক্র', combustOrb: 9 },
        { id: swisseph.SE_SATURN !== undefined ? swisseph.SE_SATURN : 6, key: 'saturn', nameEn: 'Saturn', nameBn: 'শনি', combustOrb: 15 },
        { id: swisseph.SE_TRUE_NODE !== undefined ? swisseph.SE_TRUE_NODE : 11, key: 'rahu', nameEn: 'Rahu', nameBn: 'রাহু', combustOrb: 0 }
      ];

      const planets = {};
      planetDefs.forEach(p => {
        const res = swisseph.swe_calc_ut(julday_ut, p.id, flag);
        const pLon = (res && res.longitude !== undefined) ? res.longitude : (Array.isArray(res) ? res[0] : 0);
        const lonNorm = (pLon + 360) % 360;
        const speed = (res && res.longitudeSpeed !== undefined) ? res.longitudeSpeed : (Array.isArray(res) ? res[3] : 0);
        const sIdx = Math.floor(lonNorm / 30);
        const degInSign = lonNorm % 30;
        const house = ((sIdx - lagnaSignIdx + 12) % 12) + 1;
        const navamshaIdx = Math.floor(lonNorm / (10 / 3)) % 12;
        const dignity = this.getPlanetaryDignity(p.key, sIdx, house);

        planets[p.key] = {
          key: p.key,
          nameEn: p.nameEn,
          nameBn: p.nameBn,
          longitude: lonNorm,
          speed,
          isRetrograde: speed < 0,
          signIndex: sIdx,
          rashi: this.RASHIS[sIdx],
          degreeInSign: degInSign,
          degStr: this.formatDegree(degInSign),
          house,
          navamsha: this.RASHIS[navamshaIdx],
          dignity
        };
      });

      // Ketu calculation
      const ketuLon = (planets.rahu.longitude + 180) % 360;
      const kSignIdx = Math.floor(ketuLon / 30);
      const kDegInSign = ketuLon % 30;
      const kHouse = ((kSignIdx - lagnaSignIdx + 12) % 12) + 1;
      const kNavamshaIdx = Math.floor(ketuLon / (10 / 3)) % 12;
      const kDignity = this.getPlanetaryDignity('ketu', kSignIdx, kHouse);

      planets['ketu'] = {
        key: 'ketu',
        nameEn: 'Ketu',
        nameBn: 'কেতু',
        longitude: ketuLon,
        speed: planets.rahu.speed,
        isRetrograde: true,
        signIndex: kSignIdx,
        rashi: this.RASHIS[kSignIdx],
        degreeInSign: kDegInSign,
        degStr: this.formatDegree(kDegInSign),
        house: kHouse,
        navamsha: this.RASHIS[kNavamshaIdx],
        dignity: kDignity
      };

      // Combustion Check
      const sunLon = planets.sun.longitude;
      planetDefs.forEach(pq => {
        if (pq.combustOrb > 0 && planets[pq.key]) {
          const diff = Math.abs(planets[pq.key].longitude - sunLon);
          const minDiff = Math.min(diff, 360 - diff);
          planets[pq.key].isCombust = minDiff <= pq.combustOrb;
        }
      });

      return {
        sidAsc,
        sidMoon: planets.moon.longitude,
        sidSun: planets.sun.longitude,
        ayanamsa: ayan || 23.857,
        planets
      };
    } catch (e) {
      this.logError('_calcSwisseph execution error', e);
      return null;
    }
  }

  getPureJsPlanets(julianDay, ayanamsa, lagnaSignIdx) {
    const T = (julianDay - 2451545.0) / 36525.0;

    const rawLongitudes = {
      sun: this.getSunLongitude(julianDay),
      moon: this.getMoonLongitude(julianDay),
      mars: this.getPureJsGeocentricLon(julianDay, 'mars'),
      mercury: this.getPureJsGeocentricLon(julianDay, 'mercury'),
      jupiter: this.getPureJsGeocentricLon(julianDay, 'jupiter'),
      venus: this.getPureJsGeocentricLon(julianDay, 'venus'),
      saturn: this.getPureJsGeocentricLon(julianDay, 'saturn'),
      rahu: (125.0445 - 1934.1363 * T + 36000) % 360
    };

    const defs = [
      { key: 'sun', nameEn: 'Sun', nameBn: 'রবি', combustOrb: 0 },
      { key: 'moon', nameEn: 'Moon', nameBn: 'চন্দ্র', combustOrb: 12 },
      { key: 'mars', nameEn: 'Mars', nameBn: 'মঙ্গল', combustOrb: 17 },
      { key: 'mercury', nameEn: 'Mercury', nameBn: 'বুধ', combustOrb: 13 },
      { key: 'jupiter', nameEn: 'Jupiter', nameBn: 'বৃহস্পতি', combustOrb: 11 },
      { key: 'venus', nameEn: 'Venus', nameBn: 'শুক্র', combustOrb: 9 },
      { key: 'saturn', nameEn: 'Saturn', nameBn: 'শনি', combustOrb: 15 },
      { key: 'rahu', nameEn: 'Rahu', nameBn: 'রাহু', combustOrb: 0 }
    ];

    const planets = {};
    defs.forEach(d => {
      const trop = rawLongitudes[d.key];
      const sid = (trop - ayanamsa + 360) % 360;
      const sIdx = Math.floor(sid / 30);
      const degInSign = sid % 30;
      const house = ((sIdx - lagnaSignIdx + 12) % 12) + 1;
      const navamshaIdx = Math.floor(sid / (10 / 3)) % 12;
      const dignity = this.getPlanetaryDignity(d.key, sIdx, house);

      let speed = 1.0;
      let isRetrograde = false;
      if (['mars', 'mercury', 'jupiter', 'venus', 'saturn'].includes(d.key)) {
        speed = this.getPureJsGeocentricSpeed(julianDay, d.key);
        isRetrograde = speed < 0;
      } else if (d.key === 'rahu') {
        speed = -0.05;
        isRetrograde = true;
      }

      planets[d.key] = {
        key: d.key,
        nameEn: d.nameEn,
        nameBn: d.nameBn,
        longitude: sid,
        speed,
        isRetrograde,
        signIndex: sIdx,
        rashi: this.RASHIS[sIdx],
        degreeInSign: degInSign,
        degStr: this.formatDegree(degInSign),
        house,
        navamsha: this.RASHIS[navamshaIdx],
        dignity
      };
    });

    const ketuLon = (planets.rahu.longitude + 180) % 360;
    const kSignIdx = Math.floor(ketuLon / 30);
    const kDegInSign = ketuLon % 30;
    const kHouse = ((kSignIdx - lagnaSignIdx + 12) % 12) + 1;
    const kNavamshaIdx = Math.floor(ketuLon / (10 / 3)) % 12;
    const kDignity = this.getPlanetaryDignity('ketu', kSignIdx, kHouse);

    planets['ketu'] = {
      key: 'ketu',
      nameEn: 'Ketu',
      nameBn: 'কেতু',
      longitude: ketuLon,
      speed: planets.rahu.speed,
      isRetrograde: true,
      signIndex: kSignIdx,
      rashi: this.RASHIS[kSignIdx],
      degreeInSign: kDegInSign,
      degStr: this.formatDegree(kDegInSign),
      house: kHouse,
      navamsha: this.RASHIS[kNavamshaIdx],
      dignity: kDignity
    };

    const sunLon = planets.sun.longitude;
    defs.forEach(d => {
      if (d.combustOrb > 0 && planets[d.key]) {
        const diff = Math.abs(planets[d.key].longitude - sunLon);
        const minDiff = Math.min(diff, 360 - diff);
        planets[d.key].isCombust = minDiff <= d.combustOrb;
      }
    });

    return planets;
  }

  getTransitSaturnSign() {
    if (swisseph && typeof swisseph.swe_calc_ut === 'function') {
      try {
        const now = new Date();
        const jd = this.toJulianDay(now.getUTCFullYear(), now.getUTCMonth() + 1, now.getUTCDate(), now.getUTCHours(), now.getUTCMinutes());
        const flag = (swisseph.SEFLG_SPEED || 256) | (swisseph.SEFLG_SIDEREAL || 64 * 1024);
        const res = swisseph.swe_calc_ut(jd, swisseph.SE_SATURN !== undefined ? swisseph.SE_SATURN : 6, flag);
        const pLon = (res && res.longitude !== undefined) ? res.longitude : (Array.isArray(res) ? res[0] : null);
        if (pLon !== null && pLon !== undefined) {
          return Math.floor(((pLon + 360) % 360) / 30);
        }
      } catch (e) {
        this.logWarn('getTransitSaturnSign swisseph error', e);
      }
    }

    const now = new Date();
    const jd = this.toJulianDay(now.getUTCFullYear(), now.getUTCMonth() + 1, now.getUTCDate(), now.getUTCHours(), now.getUTCMinutes());
    const ayan = this.getLahiriAyanamsa(jd);
    const tropSat = this.getPureJsGeocentricLon(jd, 'saturn');
    const sidSat = (tropSat - ayan + 360) % 360;
    return Math.floor(sidSat / 30);
  }

  calculateSadheSati(moonSignIdx, transitSaturnSignIdx = null) {
    const currentSaturnSignIdx = (transitSaturnSignIdx !== null && transitSaturnSignIdx >= 0 && transitSaturnSignIdx <= 11)
      ? transitSaturnSignIdx
      : this.getTransitSaturnSign();

    const saturnRashi = this.RASHIS[currentSaturnSignIdx];
    const diff = (currentSaturnSignIdx - moonSignIdx + 12) % 12;

    let status = 'বর্তমানে শনির সাড়ে সাতি বা ঢাইয়া নেই (শনি অনুকূলভাবে গোচর করছে)';
    let isUnderSadheSati = false;

    if (diff === 11) {
      status = 'শনির সাড়ে সাতির ১ম পর্যায় (উত্থান বা আরোহ পর্যায়) চলছে';
      isUnderSadheSati = true;
    } else if (diff === 0) {
      status = 'শনির সাড়ে সাতির ২য় পর্যায় (চূড়ান্ত / জন্ম শনি পর্যায়) চলছে';
      isUnderSadheSati = true;
    } else if (diff === 1) {
      status = 'শনির সাড়ে সাতির ৩য় পর্যায় (অবরোহ বা সমাপ্তি পর্যায়) চলছে';
      isUnderSadheSati = true;
    } else if (diff === 3) {
      status = 'শনির ৪র্থ ঘরের ঢাইয়া (কণ্টক শনি) চলছে';
    } else if (diff === 7) {
      status = 'শনির ৮ম ঘরের ঢাইয়া (অষ্টমা শনি) চলছে';
    }

    return {
      isUnderSadheSati,
      currentTransitSaturn: `${saturnRashi.bn} রাশি (${saturnRashi.en})`,
      summary: status
    };
  }

  calculateVimshottari(birthDateStr, moonLon, targetDate = new Date()) {
    const nakSpan = 360 / 27;
    const nakIdx = Math.floor(moonLon / nakSpan);
    const degInNak = moonLon % nakSpan;
    const fracRemain = 1 - (degInNak / nakSpan);
    const startLord = this.DASHA_LORDS[nakIdx % 9];
    const balYears = fracRemain * startLord.years;

    const bDate = new Date(birthDateStr);
    let curStart = isNaN(bDate.getTime()) ? new Date() : new Date(bDate);
    const timeline = [];
    
    let curEnd = new Date(curStart.getTime() + balYears * 365.25 * 86400000);
    const fullBirthMahaStart = new Date(curEnd.getTime() - startLord.years * 365.25 * 86400000);

    timeline.push({
      lord: startLord.name,
      lordBn: startLord.nameBn,
      start: curStart.toISOString().split('T')[0],
      end: curEnd.toISOString().split('T')[0],
      fullStart: fullBirthMahaStart.toISOString().split('T')[0],
      totalYears: startLord.years,
      years: parseFloat(balYears.toFixed(2))
    });
    curStart = curEnd;

    for (let i = 1; i < 9; i++) {
      const lIdx = (nakIdx + i) % 9;
      const lord = this.DASHA_LORDS[lIdx];
      curEnd = new Date(curStart.getTime() + lord.years * 365.25 * 86400000);
      timeline.push({
        lord: lord.name,
        lordBn: lord.nameBn,
        start: curStart.toISOString().split('T')[0],
        end: curEnd.toISOString().split('T')[0],
        fullStart: curStart.toISOString().split('T')[0],
        totalYears: lord.years,
        years: lord.years
      });
      curStart = curEnd;
    }

    const tTime = targetDate.getTime();
    const activeMahadasha = timeline.find(t => new Date(t.start).getTime() <= tTime && tTime <= new Date(t.end).getTime()) || timeline[0];

    const mahaLordIndex = this.DASHA_LORDS.findIndex(d => d.name === activeMahadasha.lord);
    const mFullStart = new Date(activeMahadasha.fullStart).getTime();
    const totalMahaDurationMs = activeMahadasha.totalYears * 365.25 * 86400000;

    let aCurStart = mFullStart;
    const antardashas = [];
    for (let i = 0; i < 9; i++) {
      const aIdx = (mahaLordIndex + i) % 9;
      const aLord = this.DASHA_LORDS[aIdx];
      const aDurationMs = totalMahaDurationMs * (aLord.years / 120);
      const aCurEnd = aCurStart + aDurationMs;

      antardashas.push({
        mahaLord: activeMahadasha.lord,
        mahaLordBn: activeMahadasha.lordBn,
        antarLord: aLord.name,
        antarLordBn: aLord.nameBn,
        start: new Date(aCurStart).toISOString().split('T')[0],
        end: new Date(aCurEnd).toISOString().split('T')[0],
        summary: `${activeMahadasha.lordBn}-${aLord.nameBn}`
      });

      aCurStart = aCurEnd;
    }

    const activeAntar = antardashas.find(a => new Date(a.start).getTime() <= tTime && tTime <= new Date(a.end).getTime()) || antardashas[0];

    const activeIndex = antardashas.indexOf(activeAntar);
    let upcoming = antardashas.slice(activeIndex, activeIndex + 3);
    if (upcoming.length < 3) {
      const nextMahaIndex = (timeline.indexOf(activeMahadasha) + 1) % timeline.length;
      const nextMaha = timeline[nextMahaIndex];
      const nextMahaLordIdx = this.DASHA_LORDS.findIndex(d => d.name === nextMaha.lord);
      let nextStart = new Date(nextMaha.start).getTime();
      for (let k = 0; k < (3 - upcoming.length); k++) {
        const nextALord = this.DASHA_LORDS[(nextMahaLordIdx + k) % 9];
        const nextDur = nextMaha.totalYears * 365.25 * 86400000 * (nextALord.years / 120);
        const nextEnd = nextStart + nextDur;
        upcoming.push({
          mahaLord: nextMaha.lord,
          mahaLordBn: nextMaha.lordBn,
          antarLord: nextALord.name,
          antarLordBn: nextALord.nameBn,
          start: new Date(nextStart).toISOString().split('T')[0],
          end: new Date(nextEnd).toISOString().split('T')[0],
          summary: `${nextMaha.lordBn}-${nextALord.nameBn}`
        });
        nextStart = nextEnd;
      }
    }

    return {
      birthBalance: `${startLord.nameBn} মহাদশা (জন্মকালীন অবশিষ্ট ${balYears.toFixed(1)} বছর)`,
      currentActiveMahadasha: {
        lordBn: activeMahadasha.lordBn,
        lordEn: activeMahadasha.lord,
        start: activeMahadasha.start,
        end: activeMahadasha.end,
        summary: `${activeMahadasha.lordBn} মহাদশা (${activeMahadasha.start} থেকে ${activeMahadasha.end})`
      },
      currentActiveAntardasha: {
        antarLordBn: activeAntar.antarLordBn,
        antarLordEn: activeAntar.antarLord,
        start: activeAntar.start,
        end: activeAntar.end,
        summary: `${activeAntar.summary} অন্তর্দশা (${activeAntar.start} থেকে ${activeAntar.end})`
      },
      upcomingAntardashas: upcoming,
      timeline: timeline.slice(0, 6)
    };
  }

  calculateDivisionalCharts(sidAsc, planets) {
    const getNavamshaSign = (lon) => {
      const totalPadas = Math.floor(lon / (10 / 3));
      return totalPadas % 12;
    };

    const getDashamshaSign = (lon) => {
      const sIdx = Math.floor(lon / 30);
      const degInSign = lon % 30;
      const part = Math.floor(degInSign / 3);
      if (sIdx % 2 === 0) {
        return (sIdx + part) % 12;
      } else {
        return (sIdx + 8 + part) % 12;
      }
    };

    const d9 = {
      lagna: this.RASHIS[getNavamshaSign(sidAsc)],
      planets: {}
    };
    const d10 = {
      lagna: this.RASHIS[getDashamshaSign(sidAsc)],
      planets: {}
    };

    Object.entries(planets).forEach(([k, p]) => {
      d9.planets[k] = {
        nameBn: p.nameBn,
        nameEn: p.nameEn,
        rashi: this.RASHIS[getNavamshaSign(p.longitude)]
      };
      d10.planets[k] = {
        nameBn: p.nameBn,
        nameEn: p.nameEn,
        rashi: this.RASHIS[getDashamshaSign(p.longitude)]
      };
    });

    return { d9, d10 };
  }

  detectVedicYogas(planets, lagnaSignIdx, moonSignIdx) {
    const yogas = [];
    const p = planets;
    if (!p.sun || !p.moon || !p.mars || !p.mercury || !p.jupiter || !p.venus || !p.saturn) {
      return yogas;
    }

    // 1. Gaja Kesari Yoga (বৃহস্পতি চন্দ্র থেকে ১, ৪, ৭, ১০ম কেন্দ্রে)
    const jupFromMoon = ((p.jupiter.signIndex - moonSignIdx + 12) % 12) + 1;
    if ([1, 4, 7, 10].includes(jupFromMoon)) {
      yogas.push({
        name: 'গজকেশরী যোগ (Gaja Kesari Yoga)',
        type: 'শুভ রাজযোগ',
        desc: 'চন্দ্র থেকে কেন্দ্রে (১, ৪, ৭, ১০ম ভাবে) দেবগুরু বৃহস্পতি অবস্থান করায় এই অত্যন্ত শুভ যোগ সৃষ্টি হয়েছে। জাতক তীক্ষ্ণ বুদ্ধিসম্পন্ন, দীর্ঘজীবী, সমাজে সম্মানীয় ও সম্মানিত হন।'
      });
    }

    // 2. Budhaditya Yoga
    if (p.sun.signIndex === p.mercury.signIndex) {
      const orb = Math.abs(p.sun.longitude - p.mercury.longitude);
      const isCombust = Math.min(orb, 360 - orb) < 3.0;
      yogas.push({
        name: 'বুধাদিত্য যোগ (Budhaditya Yoga)',
        type: 'মেধা ও প্রজ্ঞা যোগ',
        desc: `রবি ও বুধের যৌথ অবস্থান জাতককে প্রখর বুদ্ধিমত্তা, বিশ্লেষণী মেধা, বাকপটুতা ও প্রশাসনিক বিচারশক্তি প্রদান করে।${isCombust ? ' (বুধ রবির অতি সন্নিকটে হওয়ায় নিয়মিত সরস্বতী বন্দনা কল্যাণকর)' : ''}`
      });
    }

    // 3. Pancha Mahapurusha Yogas
    const kendras = [1, 4, 7, 10];
    if (kendras.includes(p.mars.house) && [0, 7, 9].includes(p.mars.signIndex)) {
      yogas.push({
        name: 'রুচক মহাপুরুষ যোগ (Ruchaka Yoga)',
        type: 'পঞ্চ মহাপুরুষ যোগ',
        desc: 'মঙ্গল কেন্দ্রে স্বক্ষেত্র (মেষ/বৃশ্চিক) বা তুঙ্গক্ষেত্রে (মকর) অবস্থান করায় রুচক যোগ সৃষ্টি হয়েছে। জাতক অতুলনীয় সাহস, নেতৃত্বের ক্ষমতা, প্রতিরক্ষা/পুলিশ বা টেকনিক্যাল ক্ষেত্রে শীর্ষ সাফল্য লাভ করেন।'
      });
    }
    if (kendras.includes(p.mercury.house) && [2, 5].includes(p.mercury.signIndex)) {
      yogas.push({
        name: 'ভদ্র মহাপুরুষ যোগ (Bhadra Yoga)',
        type: 'পঞ্চ মহাপুরুষ যোগ',
        desc: 'বুধ কেন্দ্রে নিজ বা তুঙ্গক্ষেত্রে (মিথুন/কন্যা) অবস্থান করায় ভদ্র যোগ সৃষ্টি হয়েছে। জাতক প্রখর বাকশক্তি, ব্যবসায়িক ধীশক্তি ও বুদ্ধিবৃত্তিক ক্ষেত্রে প্রতিষ্ঠা পান।'
      });
    }
    if (kendras.includes(p.jupiter.house) && [3, 8, 11].includes(p.jupiter.signIndex)) {
      yogas.push({
        name: 'হংস মহাপুরুষ যোগ (Hamsa Yoga)',
        type: 'পঞ্চ মহাপুরুষ যোগ',
        desc: 'বৃহস্পতি কেন্দ্রে তুঙ্গ (কর্কট) বা নিজক্ষেত্রে (ধনু/মীন) থাকায় হংস যোগ সৃষ্টি হয়েছে। জাতক সাত্ত্বিক, ধার্মিক, প্রাজ্ঞ এবং সমাজহিতৈষী ব্যক্তিত্ব হন।'
      });
    }
    if (kendras.includes(p.venus.house) && [1, 6, 11].includes(p.venus.signIndex)) {
      yogas.push({
        name: 'মালব্য মহাপুরুষ যোগ (Malavya Yoga)',
        type: 'পঞ্চ মহাপুরুষ যোগ',
        desc: 'শুক্র কেন্দ্রে স্বক্ষেত্র (বৃষ/তুলা) বা তুঙ্গক্ষেত্রে (মীন) থাকায় মালব্য যোগ হয়েছে। জাতক ঐশ্বর্যশালী, সৌখিন জীবন, যানবাহন-সম্পদ এবং চারুকলা ও সৃজনশীলতায় বিশেষ সৌভাগ্য পান।'
      });
    }
    if (kendras.includes(p.saturn.house) && [6, 9, 10].includes(p.saturn.signIndex)) {
      yogas.push({
        name: 'শশক মহাপুরুষ যোগ (Shasha Yoga)',
        type: 'পঞ্চ মহাপুরুষ যোগ',
        desc: 'শনি কেন্দ্রে তুঙ্গ (তুলা) বা স্বক্ষেত্রে (মকর/কুম্ভ) থাকায় শশক যোগ হয়েছে। জাতক অধ্যবসায়ী, জননেতা এবং বৃহৎ প্রতিষ্ঠান বা রাজনৈতিক ক্ষেত্রে প্রভাবশালী হন।'
      });
    }

    // 4. Guru Chandal Yoga
    if (p.rahu && p.jupiter.signIndex === p.rahu.signIndex) {
      yogas.push({
        name: 'গুরু চণ্ডাল যোগ (Guru Chandal Yoga)',
        type: 'সতর্কতামূলক যোগ',
        desc: 'বৃহস্পতি ও রাহুর একত্রে অবস্থান চিন্তাধারায় অসঙ্গতি তৈরি করতে পারে। প্রতিকার হিসেবে শিব আরাধনা ও গুরুজনের প্রতি শ্রদ্ধা ফলদায়ক।'
      });
    }

    // 5. Chandra-Shani Visha Yoga
    if (p.moon.signIndex === p.saturn.signIndex) {
      yogas.push({
        name: 'বিষ যোগ (Chandra-Shani Visha Yoga)',
        type: 'মানসিক প্রভাবক যোগ',
        desc: 'চন্দ্র ও শনি এক রাশিতে থাকায় জাতকের মনে মাঝে মাঝে বিষণ্ণতা বা একাকীত্বের প্রবণতা আসে; তবে এটি গভীর দার্শনিক ও আধ্যাত্মিক মনন দেয়।'
      });
    }

    // 6. Kemadruma Yoga
    const house2FromMoon = (moonSignIdx + 1) % 12;
    const house12FromMoon = (moonSignIdx + 11) % 12;
    const nonShadowPlanets = ['sun', 'mars', 'mercury', 'jupiter', 'venus', 'saturn'];
    const hasIn2or12 = nonShadowPlanets.some(k => p[k].signIndex === house2FromMoon || p[k].signIndex === house12FromMoon);
    if (!hasIn2or12) {
      const hasMoonKendraCancel = nonShadowPlanets.some(k => {
        const fromMoon = ((p[k].signIndex - moonSignIdx + 12) % 12) + 1;
        return [1, 4, 7, 10].includes(fromMoon);
      });
      const hasLagnaKendraCancel = nonShadowPlanets.some(k => [1, 4, 7, 10].includes(p[k].house));
      const hasKendraCancel = hasMoonKendraCancel || hasLagnaKendraCancel;

      yogas.push({
        name: 'কেমদ্রুম যোগ (Kemadruma Yoga)',
        type: hasKendraCancel ? 'কেমদ্রুম ভঙ্গ শুভ রাজযোগ' : 'আর্থিক ওঠানামা যোগ',
        desc: hasKendraCancel 
          ? 'চন্দ্রের আশপাশে গ্রহ না থাকায় কেমদ্রুম যোগ হলেও কেন্দ্রে গ্রহ থাকায় তা ভঙ্গ হয়েছে (কেমদ্রুম ভঙ্গ যোগ)।'
          : 'চন্দ্রের ২য় ও ১২শ ভাবে গ্রহ না থাকায় সাময়িক আর্থিক উত্থান-পতন দেখা দিতে পারে।'
      });
    }

    return yogas;
  }

  calculateAyurvedicTridosha(lagnaSignIdx, moonSignIdx, planets) {
    const lagnaElem = this.RASHIS[lagnaSignIdx].element;
    const moonElem = this.RASHIS[moonSignIdx].element;

    let primaryDosha = 'বাত (Vata)';
    let constitutionDesc = '';

    if (lagnaElem.includes('Fire') || moonElem.includes('Fire')) {
      primaryDosha = 'পিত্ত (Pitta - তেজ ও পরিপাক)';
      constitutionDesc = 'উচ্চ জীবনীশক্তি, দৃঢ় মনোবল ও দ্রুত সিদ্ধান্ত গ্রহণের শক্তি। অ্যাসিডিটি, রক্তচাপ ও মানসিক অস্থিরতা থেকে সুরক্ষায় হালকা খাবার ও পর্যাপ্ত জল পান জরুরি।';
    } else if (lagnaElem.includes('Water') || moonElem.includes('Water')) {
      primaryDosha = 'কফ (Kapha - স্থায়িত্ব ও স্নিগ্ধতা)';
      constitutionDesc = 'ধৈর্যশীল, স্নেহশীল ও শান্ত স্বভাব। শ্লেষ্মা, সাইনাস ও অলসতা পরিহার করতে নিয়মিত যোগব্যায়াম ও সক্রিয় জীবনযাত্রা বজায় রাখা আবশ্যক।';
    } else {
      primaryDosha = 'বাত (Vata - বায়ু ও স্নায়ুতন্ত্র)';
      constitutionDesc = 'সৃজনশীল মনন, দ্রুত চিন্তা ও কল্পনাশক্তি। স্নায়বিক চাপ, অনিদ্রা ও গ্যাসীয় সমস্যা এড়াতে নিয়মিত মেডিটেশন ও সুষম জীবনধারা উপকারী।';
    }

    return {
      primaryDosha,
      constitutionDesc
    };
  }

  getPersonalizedRemedies(lagnaSignIdx) {
    const lagneshaKey = this.RASHIS[lagnaSignIdx].lordKey;
    const bhagyeshSignIdx = (lagnaSignIdx + 8) % 12;
    const bhagyeshKey = this.RASHIS[bhagyeshSignIdx].lordKey;

    const GEM_MAP = {
      sun: { gem: 'মাণিক্য (Ruby)', metal: 'স্বর্ণ বা তামা', finger: 'অনামিকা (Ring Finger)', day: 'রবিবার সকালে', mantra: 'ওঁ সূর্যায় নমঃ' },
      moon: { gem: 'মুক্তো (Pearl)', metal: 'খাঁটি রূপা', finger: 'কনিষ্ঠা (Little Finger)', day: 'সোমবার সকালে', mantra: 'ওঁ সোমায় নমঃ' },
      mars: { gem: 'রক্তপ্রবাল (Red Coral)', metal: 'রূপা বা তামা', finger: 'অনামিকা (Ring Finger)', day: 'মঙ্গলবার সকালে', mantra: 'ওঁ ভৌমায় নমঃ' },
      mercury: { gem: 'পান্না (Emerald)', metal: 'স্বর্ণ বা রূপা', finger: 'কনিষ্ঠা (Little Finger)', day: 'বুধবার সকালে', mantra: 'ওঁ বুধায় নমঃ' },
      jupiter: { gem: 'পোখরাজ (Yellow Sapphire)', metal: 'স্বর্ণ বা পঞ্চধাতু', finger: 'তর্জনী (Index Finger)', day: 'বৃহস্পতিবার সকালে', mantra: 'ওঁ বৃহস্পতয়ে নমঃ' },
      venus: { gem: 'হিরে / ওপাল (Diamond / Opal)', metal: 'স্বর্ণ বা রূপা', finger: 'মধ্যমা বা অনামিকা', day: 'শুক্রবার সকালে', mantra: 'ওঁ শুক্রায় নমঃ' },
      saturn: { gem: 'নীলা বা অ্যামেথিস্ট (Blue Sapphire / Amethyst)', metal: 'পঞ্চধাতু বা রূপা', finger: 'মধ্যমা (Middle Finger)', day: 'শনিবার সন্ধ্যায়', mantra: 'ওঁ শনৈশ্চরায় নমঃ' }
    };

    const lagnaGem = GEM_MAP[lagneshaKey] || GEM_MAP.jupiter;
    const bhagyaGem = GEM_MAP[bhagyeshKey] || GEM_MAP.sun;

    let rudraksha = '৩ বা ৫ মুখী রুদ্রাক্ষ';
    if (lagneshaKey === 'saturn') rudraksha = '৭ মুখী বা ১৪ মুখী রুদ্রাক্ষ';
    else if (lagneshaKey === 'jupiter') rudraksha = '৫ মুখী রুদ্রাক্ষ';
    else if (lagneshaKey === 'sun') rudraksha = '১ মুখী বা ১২ মুখী রুদ্রাক্ষ';
    else if (lagneshaKey === 'mars') rudraksha = '৩ মুখী রুদ্রাক্ষ';

    return {
      lifeStone: {
        purpose: 'লগ্নাধিপতির রত্ন (শারীরিক বল, স্বাস্থ্য ও আত্মবিশ্বাস)',
        ...lagnaGem
      },
      luckyStone: {
        purpose: 'ভাগ্যাধিপতির রত্ন (সৌভাগ্য, কর্মোন্নতি ও বাধা দূরীকরণ)',
        ...bhagyaGem
      },
      rudraksha,
      karmaRemedies: [
        'প্রতিদিন স্নানের পর তামার পাত্রে জল নিয়ে সূর্যকে অর্ঘ্য নিবেদন ও ওঁ সূর্যায় নমঃ জপ।',
        'প্রতি শনিবার অসচ্ছল বা অভাবী ব্যক্তিকে খাদ্য দান বা বস্ত্র দান করা শনি-রাহুর কুপ্রভাব মুক্ত করে।',
        'বাড়ির উত্তর-পূর্ব (ঈশান) কোণ সর্বদা পরিষ্কার ও উন্মুক্ত রাখুন।'
      ]
    };
  }

  calculateManglik(planets, lagnaSignIdx, moonSignIdx) {
    const mars = planets.mars;
    if (!mars) return { isManglik: false, summary: 'মঙ্গল অবস্থান অপ্রাপ্য' };

    const marsHouseFromLagna = mars.house;
    const marsHouseFromMoon = ((mars.signIndex - moonSignIdx + 12) % 12) + 1;

    const MANGLIK_HOUSES = [1, 4, 7, 8, 12];
    const isLagnaManglik = MANGLIK_HOUSES.includes(marsHouseFromLagna);
    const isMoonManglik = MANGLIK_HOUSES.includes(marsHouseFromMoon);
    const isManglik = isLagnaManglik || isMoonManglik;

    let cancellation = null;
    if (isManglik) {
      if (mars.signIndex === 0 || mars.signIndex === 7) {
        cancellation = 'মঙ্গল নিজক্ষেত্রে (মেষ/বৃশ্চিক) থাকায় মাঙ্গলিক দোষ প্রশমিত/ভঙ্গ';
      } else if (mars.signIndex === 9) {
        cancellation = 'মঙ্গল তুঙ্গক্ষেত্রে (মকর) থাকায় মাঙ্গলিক দোষ ভঙ্গ';
      } else if (planets.jupiter) {
        const jupMarsDist = ((mars.house - planets.jupiter.house + 12) % 12) + 1;
        if ([1, 5, 7, 9].includes(jupMarsDist)) {
          cancellation = 'বৃহস্পতির শুভ দৃষ্টি বা প্রভাবে মাঙ্গলিক দোষের তীব্রতা প্রশমিত/ভঙ্গ';
        }
      }
    }

    const posDesc = (isLagnaManglik && isMoonManglik)
      ? `লগ্ন থেকে ${marsHouseFromLagna}ম ও চন্দ্র থেকে ${marsHouseFromMoon}ম ভাবে মঙ্গল`
      : (isLagnaManglik ? `লগ্ন থেকে ${marsHouseFromLagna}ম ভাবে মঙ্গল (লগ্ন মাঙ্গলিক)` : `চন্দ্র থেকে ${marsHouseFromMoon}ম ভাবে মঙ্গল (চন্দ্র মাঙ্গলিক)`);

    return {
      isManglik,
      isLagnaManglik,
      isMoonManglik,
      marsHouseFromLagna,
      marsHouseFromMoon,
      hasCancellation: Boolean(cancellation),
      cancellationReason: cancellation,
      summary: isManglik
        ? (cancellation
            ? `মাঙ্গলিক প্রভাব বিদ্যমান (${posDesc}), তবে ${cancellation}`
            : `মাঙ্গলিক দোষ বিদ্যমান (${posDesc})`)
        : 'মাঙ্গলিক দোষ নেই (মঙ্গল শুভ ভাবে অবস্থিত)'
    };
  }

  calculateKalsarpa(planets, lagnaSignIdx) {
    if (!planets.rahu || !planets.ketu) return { isKalsarpa: false, summary: 'রাহু/কেতু অপ্রাপ্য' };

    const rahuLon = planets.rahu.longitude;
    let planetsOneSide = 0;
    const sevenPlanets = ['sun', 'moon', 'mars', 'mercury', 'jupiter', 'venus', 'saturn'];

    sevenPlanets.forEach(k => {
      if (planets[k]) {
        const diff = (planets[k].longitude - rahuLon + 360) % 360;
        if (diff < 180) planetsOneSide++;
      }
    });

    const isKalsarpa = (planetsOneSide === 0 || planetsOneSide === 7);
    const isAnshikKalsarpa = (planetsOneSide === 1 || planetsOneSide === 6);
    const rahuHouse = planets.rahu.house || 1;
    const kalsarpaName = this.KALSARPA_NAMES[rahuHouse - 1] || 'কালসর্প যোগ';

    return {
      isKalsarpa,
      isAnshikKalsarpa,
      name: isKalsarpa ? kalsarpaName : (isAnshikKalsarpa ? `আংশিক ${kalsarpaName}` : 'নেই'),
      summary: isKalsarpa
        ? `পূর্ণ ${kalsarpaName} বিদ্যমান (সমস্ত গ্রহ রাহু-কেতু অক্ষের একপাশে)`
        : (isAnshikKalsarpa
            ? `আংশিক ${kalsarpaName} বিদ্যমান (একটি গ্রহ অক্ষের বাইরে)`
            : 'কালসর্প যোগ নেই (গ্রহগণ মুক্তভাবে বিন্যস্ত)')
    };
  }

  calculateHouseDistribution(lagnaSignIdx, planets) {
    const houses = [];
    for (let h = 1; h <= 12; h++) {
      const sIdx = (lagnaSignIdx + h - 1) % 12;
      const occupants = [];
      Object.values(planets).forEach(pl => {
        if (pl.house === h) {
          occupants.push({
            nameBn: pl.nameBn,
            nameEn: pl.nameEn,
            degStr: pl.degStr,
            isRetrograde: pl.isRetrograde,
            isCombust: pl.isCombust,
            dignity: pl.dignity
          });
        }
      });
      houses.push({
        houseNum: h,
        sign: this.RASHIS[sIdx],
        ruler: this.RASHIS[sIdx].ruler,
        occupants
      });
    }
    return houses;
  }

  parseDateString(str) {
    if (!str || typeof str !== 'string') return null;
    const bnDigits = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
    let norm = str.trim();
    bnDigits.forEach((bn, idx) => {
      norm = norm.replace(new RegExp(bn, 'g'), String(idx));
    });

    const monthsMap = {
      'jan': 1, 'january': 1, 'জানুয়ারি': 1, 'জানুয়ারি': 1,
      'feb': 2, 'february': 2, 'ফেব্রুয়ারি': 2, 'ফেব্রুয়ারি': 2,
      'mar': 3, 'march': 3, 'মার্চ': 3,
      'apr': 4, 'april': 4, 'এপ্রিল': 4,
      'may': 5, 'মে': 5,
      'jun': 6, 'june': 6, 'জুন': 6,
      'jul': 7, 'july': 7, 'জুলাই': 7,
      'aug': 8, 'august': 8, 'আগস্ট': 8, 'অগাস্ট': 8,
      'sep': 9, 'september': 9, 'সেপ্টেম্বর': 9,
      'oct': 10, 'october': 10, 'অক্টোবর': 10,
      'nov': 11, 'november': 11, 'নভেম্বর': 11,
      'dec': 12, 'december': 12, 'ডিসেম্বর': 12
    };

    const isValidDate = (y, m, d) => {
      if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1800 || y > 2100) return false;
      const testDate = new Date(Date.UTC(y, m - 1, d));
      return testDate.getUTCFullYear() === y && (testDate.getUTCMonth() + 1) === m && testDate.getUTCDate() === d;
    };

    const matchOrd1 = norm.match(/(\d{1,2})(?:st|nd|rd|th|ই|এ|শে)?\s+([a-zA-Z\u0980-\u09FF]+)\s+(\d{4})/i);
    const matchOrd2 = norm.match(/([a-zA-Z\u0980-\u09FF]+)\s+(\d{1,2})(?:st|nd|rd|th|ই|এ|শে)?[,\s]+(\d{4})/i);
    if (matchOrd1) {
      const d = parseInt(matchOrd1[1], 10);
      const mStr = matchOrd1[2].toLowerCase().trim();
      const y = parseInt(matchOrd1[3], 10);
      if (monthsMap[mStr] && isValidDate(y, monthsMap[mStr], d)) {
        return { day: d, month: monthsMap[mStr], year: y };
      }
    } else if (matchOrd2) {
      const mStr = matchOrd2[1].toLowerCase().trim();
      const d = parseInt(matchOrd2[2], 10);
      const y = parseInt(matchOrd2[3], 10);
      if (monthsMap[mStr] && isValidDate(y, monthsMap[mStr], d)) {
        return { day: d, month: monthsMap[mStr], year: y };
      }
    }

    const numMatch = norm.match(/(\d{1,4})[/\-.](\d{1,2})[/\-.](\d{1,4})/);
    if (numMatch) {
      let p1 = parseInt(numMatch[1], 10);
      let p2 = parseInt(numMatch[2], 10);
      let p3 = parseInt(numMatch[3], 10);
      if (p1 > 1800 && p1 < 2100 && isValidDate(p1, p2, p3)) {
        return { year: p1, month: p2, day: p3 };
      }
      if (p3 > 1800 && p3 < 2100 && isValidDate(p3, p2, p1)) {
        return { year: p3, month: p2, day: p1 };
      }
    }

    return null;
  }

  parseBengaliTime(text) {
    if (!text || typeof text !== 'string') return null;

    const bnDigits = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
    let norm = text;
    bnDigits.forEach((bn, idx) => {
      norm = norm.replace(new RegExp(bn, 'g'), String(idx));
    });

    const timePatterns = [
      /(?:^|[^\d])(রাত|ভোর|সকাল|দুপুর|বিকাল|সন্ধ্যা|বিকেল)\s*(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|টা|টায়|টায়|ঘটিকায়|ঘটিকায়|baje)?(?=[^\d]|$)/i,
      /(?:^|[^\d])(\d{1,2})[:.](\d{2})\s*(am|pm|এএম|পিএম)?(?=[^\d]|$)/i,
      /(?:^|[^\d])(\d{1,2})\s*(টা|টায়|টায়|ঘটিকায়|ঘটিকায়|baje|am|pm|এএম|পিএম)(?=[^\d]|$)/i
    ];

    let match = false;
    let modifier = '';
    let h = -1;
    let m = 0;
    let ampm = '';

    for (const regex of timePatterns) {
      const mRes = norm.match(regex);
      if (mRes) {
        if (regex === timePatterns[0]) {
          modifier = (mRes[1] || '').trim();
          h = parseInt(mRes[2], 10);
          m = mRes[3] ? parseInt(mRes[3], 10) : 0;
          ampm = (mRes[4] || '').toLowerCase();
        } else if (regex === timePatterns[1]) {
          h = parseInt(mRes[1], 10);
          m = parseInt(mRes[2], 10);
          ampm = (mRes[3] || '').toLowerCase();
        } else if (regex === timePatterns[2]) {
          h = parseInt(mRes[1], 10);
          m = 0;
          ampm = (mRes[2] || '').toLowerCase();
        }
        match = true;
        break;
      }
    }

    if (!match || isNaN(h) || h < 0 || h > 23 || m < 0 || m > 59) return null;

    if (ampm === 'pm' && h < 12) h += 12;
    if (ampm === 'am' && h === 12) h = 0;

    if (modifier === 'রাত') {
      if (h === 12) h = 0;
      else if (h >= 1 && h <= 4) { /* 01:00 to 04:00 AM */ }
      else if (h >= 8 && h <= 11) h += 12;
    } else if (modifier === 'ভোর' || modifier === 'সকাল') {
      if (h === 12) h = 0;
    } else if (modifier === 'দুপুর') {
      if (h === 12) h = 12;
      else if (h >= 1 && h <= 4) h += 12;
    } else if (modifier === 'বিকাল' || modifier === 'বিকেল' || modifier === 'সন্ধ্যা') {
      if (h < 12) h += 12;
    }

    return { hour: h, minute: m };
  }

  _assembleKundliResult({
    engineUsed,
    year, month, day, hour, minute,
    coords, effectiveTzOffset,
    sidAsc, sidMoon, sidSun, ayanamsa, planets
  }) {
    const lagnaSignIndex = Math.floor(sidAsc / 30);
    const lagnaDegreeInSign = sidAsc % 30;
    const lagnaInfo = this.RASHIS[lagnaSignIndex % 12];

    const moonSignIndex = Math.floor(sidMoon / 30);
    const moonDegreeInSign = sidMoon % 30;
    const rashiInfo = this.RASHIS[moonSignIndex % 12];

    const sunSignIndex = Math.floor(sidSun / 30);
    const sunInfo = this.RASHIS[sunSignIndex % 12];

    const nakshatraIndex = Math.floor(sidMoon / (360 / 27));
    const nakshatraInfo = this.NAKSHATRAS[nakshatraIndex % 27];
    const nakshatraRemDeg = sidMoon % (360 / 27);
    const pada = Math.min(4, Math.max(1, Math.floor(nakshatraRemDeg / 3.33333333) + 1));

    const birthDateStr = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const dashaResult = this.calculateVimshottari(birthDateStr, sidMoon);
    const manglikResult = this.calculateManglik(planets, lagnaSignIndex, moonSignIndex);
    const kalsarpaResult = this.calculateKalsarpa(planets, lagnaSignIndex);
    const sadheSatiResult = this.calculateSadheSati(moonSignIndex);
    const houseDistribution = this.calculateHouseDistribution(lagnaSignIndex, planets);
    const divisionalCharts = this.calculateDivisionalCharts(sidAsc, planets);
    const vedicYogas = this.detectVedicYogas(planets, lagnaSignIndex, moonSignIndex);
    const tridosha = this.calculateAyurvedicTridosha(lagnaSignIndex, moonSignIndex, planets);
    const remedies = this.getPersonalizedRemedies(lagnaSignIndex);
    const ashtakavarga = this.calculateAshtakavarga(planets, lagnaSignIndex);

    return {
      engine: engineUsed,
      input: {
        date: birthDateStr,
        time: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
        place: coords.name,
        lat: coords.lat,
        lon: coords.lon,
        timezone: `UTC+${effectiveTzOffset}`,
        isFallbackLocation: Boolean(coords.isFallback)
      },
      calculation: {
        ayanamsa: `${ayanamsa.toFixed(4)}° (Lahiri / Chitra Paksha)`,
        lagna: {
          signBn: `${lagnaInfo.bn} লগ্ন`,
          signEn: `${lagnaInfo.en} Ascendant`,
          degree: this.formatDegree(lagnaDegreeInSign),
          fullDegree: sidAsc.toFixed(2),
          ruler: lagnaInfo.ruler,
          element: lagnaInfo.element
        },
        moonRashi: {
          signBn: `${rashiInfo.bn} রাশি`,
          signEn: `${rashiInfo.en} Moon Sign`,
          degree: this.formatDegree(moonDegreeInSign),
          fullDegree: sidMoon.toFixed(2),
          ruler: rashiInfo.ruler,
          element: rashiInfo.element
        },
        sunRashi: {
          signBn: `${sunInfo.bn} রাশি`,
          signEn: `${sunInfo.en} Sun Sign`
        },
        nakshatra: {
          nameBn: nakshatraInfo.bn,
          nameEn: nakshatraInfo.en,
          pada: pada,
          lord: nakshatraInfo.lord
        },
        planets,
        bhavas: houseDistribution,
        divisionalCharts,
        ashtakavarga,
        dasha: dashaResult,
        yogas: {
          manglik: manglikResult,
          kalsarpa: kalsarpaResult,
          sadheSati: sadheSatiResult,
          specialYogas: vedicYogas
        },
        healthTridosha: tridosha,
        remedies
      }
    };
  }

  async calculateKundliAsync(params = {}) {
    let { year, month, day, hour, minute, tzOffsetHours = null, placeName = null, lat = null, lon = null, dob, tob, pob, place } = params;

    if ((!year || !month || !day) && dob) {
      const parsedD = this.parseDateString(String(dob));
      if (parsedD) {
        year = parsedD.year;
        month = parsedD.month;
        day = parsedD.day;
      }
    }

    if ((hour === undefined || minute === undefined) && tob) {
      const parsedT = this.parseBengaliTime(String(tob));
      if (parsedT) {
        hour = parsedT.hour;
        minute = parsedT.minute;
      }
    }

    if (!placeName && (pob || place)) {
      placeName = pob || place;
    }

    const parsedH = parseInt(hour, 10);
    const parsedM = parseInt(minute, 10);
    hour = (!isNaN(parsedH) && parsedH >= 0 && parsedH <= 23) ? parsedH : 12;
    minute = (!isNaN(parsedM) && parsedM >= 0 && parsedM <= 59) ? parsedM : 0;
    year = parseInt(year, 10) || 2000;
    month = parseInt(month, 10) || 1;
    day = parseInt(day, 10) || 1;

    let coords = { lat: 22.3700, lon: 87.5500, name: 'Balichak, Paschim Medinipur', tzOffsetHours: 5.5, isFallback: true };
    if (lat !== null && lon !== null && !isNaN(lat) && !isNaN(lon)) {
      const detectedTz = tzOffsetHours !== null ? tzOffsetHours : this.detectTimezoneOffset(placeName, lat, lon, year);
      coords = { lat: parseFloat(lat), lon: parseFloat(lon), name: placeName || 'Custom Location', tzOffsetHours: detectedTz, isFallback: false };
    } else if (placeName) {
      coords = await this.resolveCoordinatesUniversal(placeName, year);
    }

    const effectiveTzOffset = (tzOffsetHours !== null && !isNaN(tzOffsetHours)) ? tzOffsetHours : (coords.tzOffsetHours || 5.5);
    const { utcYear, utcMonth, utcDay, utcHour, utcMinute } = this._resolveUtcDateTime(year, month, day, hour, minute, effectiveTzOffset);

    let sidAsc = null;
    let sidMoon = null;
    let sidSun = null;
    let ayanamsa = null;
    let planets = null;
    let engineUsed = 'Pure JS Astronomical Engine (Lahiri Ayanamsa)';

    if (swisseph) {
      const swRes = this._calcSwisseph({
        utcYear,
        utcMonth,
        utcDay,
        utcHour,
        utcMinute,
        lat: coords.lat,
        lon: coords.lon
      });

      if (swRes && swRes.planets) {
        sidAsc = swRes.sidAsc;
        sidMoon = swRes.sidMoon;
        sidSun = swRes.sidSun;
        ayanamsa = swRes.ayanamsa;
        planets = swRes.planets;
        engineUsed = 'Official Swiss Ephemeris Binding (Astrodienst)';
      }
    }

    const julianDay = this.toJulianDay(utcYear, utcMonth, utcDay, utcHour, utcMinute);

    if (planets === null) {
      ayanamsa = this.getLahiriAyanamsa(julianDay);
      const gmst = this.getGMST(julianDay, utcHour, utcMinute);

      const tropAsc = this.getAscendant(julianDay, gmst, coords.lat, coords.lon);
      sidAsc = (tropAsc - ayanamsa + 360) % 360;

      const tropMoon = this.getMoonLongitude(julianDay);
      sidMoon = (tropMoon - ayanamsa + 360) % 360;

      const tropSun = this.getSunLongitude(julianDay);
      sidSun = (tropSun - ayanamsa + 360) % 360;

      const lagnaSignIndex = Math.floor(sidAsc / 30);
      planets = this.getPureJsPlanets(julianDay, ayanamsa, lagnaSignIndex);
    }

    return this._assembleKundliResult({
      engineUsed,
      year, month, day, hour, minute,
      coords, effectiveTzOffset,
      sidAsc, sidMoon, sidSun, ayanamsa, planets
    });
  }

  calculateKundli(params = {}) {
    let { year, month, day, hour = 12, minute = 0, tzOffsetHours = null, placeName = null, lat = null, lon = null } = params;

    const parsedH = parseInt(hour, 10);
    const parsedM = parseInt(minute, 10);
    hour = (!isNaN(parsedH) && parsedH >= 0 && parsedH <= 23) ? parsedH : 12;
    minute = (!isNaN(parsedM) && parsedM >= 0 && parsedM <= 59) ? parsedM : 0;
    year = parseInt(year, 10) || 2000;
    month = parseInt(month, 10) || 1;
    day = parseInt(day, 10) || 1;

    let coords = { lat: 22.3700, lon: 87.5500, name: 'Balichak, Paschim Medinipur', tzOffsetHours: 5.5, isFallback: true };
    if (lat !== null && lon !== null && !isNaN(lat) && !isNaN(lon)) {
      const tz = tzOffsetHours !== null ? tzOffsetHours : this.detectTimezoneOffset(placeName, lat, lon, year);
      coords = { lat: parseFloat(lat), lon: parseFloat(lon), name: placeName || 'Custom Location', tzOffsetHours: tz, isFallback: false };
    } else if (placeName) {
      coords = this.resolveCoordinates(placeName, year);
    }

    const effectiveTzOffset = (tzOffsetHours !== null && !isNaN(tzOffsetHours)) ? tzOffsetHours : (coords.tzOffsetHours || 5.5);
    const { utcYear, utcMonth, utcDay, utcHour, utcMinute } = this._resolveUtcDateTime(year, month, day, hour, minute, effectiveTzOffset);

    let sidAsc = null;
    let sidMoon = null;
    let sidSun = null;
    let ayanamsa = null;
    let planets = null;
    let engineUsed = 'Pure JS Astronomical Engine (Lahiri Ayanamsa)';

    if (swisseph) {
      const swRes = this._calcSwisseph({
        utcYear,
        utcMonth,
        utcDay,
        utcHour,
        utcMinute,
        lat: coords.lat,
        lon: coords.lon
      });

      if (swRes && swRes.planets) {
        sidAsc = swRes.sidAsc;
        sidMoon = swRes.sidMoon;
        sidSun = swRes.sidSun;
        ayanamsa = swRes.ayanamsa;
        planets = swRes.planets;
        engineUsed = 'Official Swiss Ephemeris Binding (Astrodienst)';
      }
    }

    const julianDay = this.toJulianDay(utcYear, utcMonth, utcDay, utcHour, utcMinute);

    if (planets === null) {
      ayanamsa = this.getLahiriAyanamsa(julianDay);
      const gmst = this.getGMST(julianDay, utcHour, utcMinute);

      const tropAsc = this.getAscendant(julianDay, gmst, coords.lat, coords.lon);
      sidAsc = (tropAsc - ayanamsa + 360) % 360;

      const tropMoon = this.getMoonLongitude(julianDay);
      sidMoon = (tropMoon - ayanamsa + 360) % 360;

      const tropSun = this.getSunLongitude(julianDay);
      sidSun = (tropSun - ayanamsa + 360) % 360;

      const lagnaSignIndex = Math.floor(sidAsc / 30);
      planets = this.getPureJsPlanets(julianDay, ayanamsa, lagnaSignIndex);
    }

    return this._assembleKundliResult({
      engineUsed,
      year, month, day, hour, minute,
      coords, effectiveTzOffset,
      sidAsc, sidMoon, sidSun, ayanamsa, planets
    });
  }

  parseBirthDetailsFromText(text) {
    if (!text || typeof text !== 'string') return null;

    const isAstrologyRelated = /লগ্ন|রাশি|কুষ্ঠি|জন্মছক|জন্ম|born|astrolog|horoscope|lagna|rashi|kundli|nakshatra|নক্ষত্র|dob|birth/i.test(text);
    if (!isAstrologyRelated) return null;

    let day = null, month = null, year = null;
    let hour = null, minute = 0;
    let place = null;

    const parsedDate = this.parseDateString(text);
    if (parsedDate) {
      day = parsedDate.day;
      month = parsedDate.month;
      year = parsedDate.year;
    }

    const parsedTime = this.parseBengaliTime(text);
    if (parsedTime) {
      hour = parsedTime.hour;
      minute = parsedTime.minute;
    }

    for (const key of this.sortedCityKeys) {
      if (text.toLowerCase().includes(key.toLowerCase())) {
        place = this.CITY_COORDINATES[key].name;
        break;
      }
    }

    if (!place) {
      const placeMatch = text.match(/(?:স্থান|place|at|in|শহর|জেলা|গ্রাম)\s*[,:]?\s*([a-zA-Z\u0980-\u09FF\s]+)(?:[(（]([a-zA-Z\u0980-\u09FF\s]+)[)）])?/i);
      if (placeMatch) {
        const candidate = (placeMatch[2] || placeMatch[1] || '').trim();
        if (candidate.length > 2 && !/^(তারিখ|সময়|সময়|am|pm|ভোর|সকাল|রাত)$/i.test(candidate)) {
          place = candidate;
        }
      }
    }

    if (day && month && year && hour !== null) {
      return {
        year,
        month,
        day,
        hour,
        minute,
        place: place || 'Balichak, Paschim Medinipur',
        isComplete: true
      };
    }

    return {
      hasAstrologyIntent: true,
      isComplete: false,
      extracted: { day, month, year, hour, minute, place }
    };
  }

  async extractAndCalculateFromContextAsync(currentText = '', history = [], summaryText = '') {
    const isAstrologyRelated = /লগ্ন|রাশি|কুষ্ঠি|জন্মছক|জন্ম|born|astrolog|horoscope|lagna|rashi|kundli|nakshatra|নক্ষত্র|dob|birth/i.test(currentText);
    if (!isAstrologyRelated) {
      return {
        hasData: false,
        hasAstrologyIntent: false
      };
    }

    const historyTexts = Array.isArray(history) 
      ? history.map(h => (h.parts ? h.parts.map(p => p.text || '').join(' ') : '')) 
      : [];

    const combinedTexts = [
      currentText,
      ...historyTexts,
      summaryText || ''
    ].join('\n');

    const parsed = this.parseBirthDetailsFromText(combinedTexts);
    if (parsed && parsed.isComplete) {
      if (parsed.place) {
        const coords = await this.resolveCoordinatesUniversal(parsed.place, parsed.year);
        parsed.lat = coords.lat;
        parsed.lon = coords.lon;
        parsed.placeName = coords.name;
        parsed.tzOffsetHours = coords.tzOffsetHours;
      }

      const calcResult = await this.calculateKundliAsync(parsed);
      const c = calcResult.calculation;
      let planetLines = '';
      if (c.planets) {
        planetLines = Object.values(c.planets).map(p => 
          `  * ${p.nameBn} (${p.nameEn}): ${p.rashi.bn} (${p.degStr}), ভাব ${p.house} [${p.dignity?.summary || 'সমক্ষেত্র'}]${p.isRetrograde ? ' [বক্রী]' : ''}${p.isCombust ? ' [অস্তমিত]' : ''}`
        ).join('\n');
      }

      const yogaLines = (c.yogas?.specialYogas && c.yogas.specialYogas.length > 0)
        ? c.yogas.specialYogas.map(y => `  * ${y.name} (${y.type}): ${y.desc}`).join('\n')
        : '  * কোনো বিশেষ ক্ষতিকর বা ব্যতিক্রমী যোগ নেই';

      return {
        hasData: true,
        hasAstrologyIntent: isAstrologyRelated,
        calculation: calcResult,
        formattedFact: `[VERIFIED VEDIC ASTRONOMICAL COMPUTATION (LAHIRI AYANAMSA - ${calcResult.engine})]:
- Date of Birth: ${calcResult.input.date}
- Time of Birth: ${calcResult.input.time} (${calcResult.input.timezone})
- Place of Birth: ${calcResult.input.place} (Lat: ${calcResult.input.lat}, Lon: ${calcResult.input.lon})${calcResult.input.isFallbackLocation ? ' [Note: Exact town not in database, calculated using regional default reference coordinates]' : ''}
- Calculated Lagna (Ascendant): ${c.lagna.signBn} (${c.lagna.signEn}) at ${c.lagna.degree} (Lord: ${c.lagna.ruler})
- Calculated Moon Sign (Rashi): ${c.moonRashi.signBn} (${c.moonRashi.signEn}) at ${c.moonRashi.degree} (Lord: ${c.moonRashi.ruler})
- Calculated Sun Sign: ${c.sunRashi?.signBn || ''} (${c.sunRashi?.signEn || ''})
- Nakshatra: ${c.nakshatra.nameBn} (${c.nakshatra.nameEn}), Pada: ${c.nakshatra.pada} (Lord: ${c.nakshatra.lord})
- Ayanamsa: ${c.ayanamsa}
- Complete Navagraha Positions with Dignity & Digbala (৯টি গ্রহের অবস্থান, ভাব ও বল):
${planetLines}
- Sarvashtakavarga Strength (অষ্টকবর্গ বল):
  * ${c.ashtakavarga?.summary || 'N/A'}
- Vimshottari Dasha (বিংশোত্তরী দশা):
  * জন্মকালীন দশা: ${c.dasha?.birthBalance || 'N/A'}
  * বর্তমান চলমান মহাদশা: ${c.dasha?.currentActiveMahadasha?.summary || 'N/A'}
  * বর্তমান চলমান অন্তর্দশা: ${c.dasha?.currentActiveAntardasha?.summary || 'N/A'}
- Special Vedic Yogas & Dosha (দোষ ও যোগ বিচার):
  * মাঙ্গলিক দোষ: ${c.yogas?.manglik?.summary || 'N/A'}
  * কালসর্প যোগ: ${c.yogas?.kalsarpa?.summary || 'N/A'}
  * শনির সাড়ে সাতি/ঢাইয়া: ${c.yogas?.sadheSati?.summary || 'N/A'} (গোচর শনি: ${c.yogas?.sadheSati?.currentTransitSaturn})
- Classical Yogas Detected:
${yogaLines}
- Ayurvedic Tridosha Health: ${c.healthTridosha?.primaryDosha} - ${c.healthTridosha?.constitutionDesc}
- Recommended Remedies:
  * জীবন রত্ন (লগ্নেশ): ${c.remedies?.lifeStone?.gem} (${c.remedies?.lifeStone?.metal}, ${c.remedies?.lifeStone?.finger}, ${c.remedies?.lifeStone?.day})
  * ভাগ্যোন্নতি রত্ন (ভাগ্যেস): ${c.remedies?.luckyStone?.gem}
  * রুদ্রাক্ষ: ${c.remedies?.rudraksha}
(CRITICAL INSTRUCTION: Use these verified mathematical values to answer the user's astrological inquiry accurately. DO NOT hallucinate different signs, planets, houses or dashas.)`
      };
    }

    return {
      hasData: false,
      hasAstrologyIntent: isAstrologyRelated
    };
  }

  async calculateForAiTool({ dob, tob, pob }) {
    try {
      if (!dob || typeof dob !== 'string') {
        return {
          success: false,
          error: 'Date of birth (dob) is required to calculate Kundli. Please specify year, month, and day.'
        };
      }

      const parsedDate = this.parseDateString(dob);
      if (!parsedDate) {
        return {
          success: false,
          error: `Could not parse date of birth from "${dob}". Please provide in YYYY-MM-DD or DD/MM/YYYY format.`
        };
      }
      const { year, month, day } = parsedDate;

      let hour = 12, minute = 0;
      let isDefaultTime = true;
      if (tob && typeof tob === 'string' && tob.trim() && !/unknown|না|নেই|জানি\s*না/i.test(tob)) {
        const parsedTime = this.parseBengaliTime(tob);
        if (parsedTime) {
          hour = parsedTime.hour;
          minute = parsedTime.minute;
          isDefaultTime = false;
        }
      }

      const cleanPob = (pob && typeof pob === 'string' && pob.trim()) ? pob.trim() : 'Balichak, Paschim Medinipur';
      const coords = await this.resolveCoordinatesUniversal(cleanPob, year);

      const calcResult = await this.calculateKundliAsync({
        year,
        month,
        day,
        hour,
        minute,
        tzOffsetHours: coords.tzOffsetHours,
        placeName: coords.name,
        lat: coords.lat,
        lon: coords.lon
      });

      return {
        success: true,
        engine: calcResult.engine,
        isDefaultTime,
        isFallbackLocation: calcResult.input.isFallbackLocation,
        input: {
          dateOfBirth: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
          timeOfBirth: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
          place: coords.name,
          latitude: coords.lat,
          longitude: coords.lon,
          timezone: calcResult.input.timezone
        },
        vedicDetails: {
          lagna: calcResult.calculation.lagna,
          moonRashi: calcResult.calculation.moonRashi,
          sunSign: calcResult.calculation.sunRashi,
          nakshatra: calcResult.calculation.nakshatra,
          ayanamsa: calcResult.calculation.ayanamsa,
          planets: calcResult.calculation.planets,
          bhavas: calcResult.calculation.bhavas,
          divisionalCharts: calcResult.calculation.divisionalCharts,
          ashtakavarga: calcResult.calculation.ashtakavarga,
          dasha: calcResult.calculation.dasha,
          yogas: calcResult.calculation.yogas,
          healthTridosha: calcResult.calculation.healthTridosha,
          remedies: calcResult.calculation.remedies
        }
      };
    } catch (err) {
      this.logError('calculateForAiTool error', err);
      return {
        success: false,
        error: `Astrology calculation error: ${err.message}`
      };
    }
  }

  formatKundliReport(astro) {
    if (!astro || !astro.success || !astro.vedicDetails) return '';
    const v = astro.vedicDetails;
    const inp = astro.input || {};

    let planetList = '';
    if (v.planets) {
      planetList = Object.values(v.planets).map(p => 
        `• *${p.nameBn}*: ${p.rashi.bn} (${p.degStr}) - ভাব ${p.house} [_${p.dignity?.summary || 'সমক্ষেত্র'}_]${p.isRetrograde ? ' _[বক্রী]_' : ''}${p.isCombust ? ' _[অস্তমিত]_' : ''}`
      ).join('\n');
    }

    const curDasha = v.dasha?.currentActiveMahadasha?.summary || 'N/A';
    const curAntar = v.dasha?.currentActiveAntardasha?.summary || 'N/A';
    const manglik = v.yogas?.manglik?.summary || 'N/A';
    const kalsarpa = v.yogas?.kalsarpa?.summary || 'N/A';
    const sadheSati = v.yogas?.sadheSati?.summary || 'N/A';
    const savSummary = v.ashtakavarga?.summary || 'N/A';

    let specialYogasList = '';
    if (v.yogas?.specialYogas && v.yogas.specialYogas.length > 0) {
      specialYogasList = v.yogas.specialYogas.map(y => `• *${y.name}*: ${y.desc}`).join('\n');
    } else {
      specialYogasList = '• সাধারণ গ্রহ বিন্যাস (কোনো তীব্র অশুভ যোগ নেই)';
    }

    let defaultTimeNotice = '';
    if (astro.isDefaultTime) {
      defaultTimeNotice = '\n⚠️ *সতর্কতা*: সঠিক জন্ম সময় না পাওয়ায় দুপুর ১২:০০ ধরে গণনা করা হয়েছে। লগ্ন ও ভাব পরিবর্তনের সম্ভাবনা রয়েছে।\n';
    }

    let fallbackLocNotice = '';
    if (astro.isFallbackLocation) {
      fallbackLocNotice = '\n📍 *স্থান দ্রষ্টব্য*: নির্দিষ্ট শহর/গ্রাম ডেটাবেসে না থাকায় আঞ্চলিক রেফারেন্স স্থানাঙ্ক ব্যবহার করা হয়েছে।\n';
    }

    return `🌟 *বৈদিক জন্মকুণ্ডলী ও রাশিফল গণনা (Swiss Ephemeris)* 🌟
━━━━━━━━━━━━━━━━━━━━━
📅 জন্ম তারিখ: *${inp.dateOfBirth || 'N/A'}*
⏰ জন্ম সময়: *${inp.timeOfBirth || '12:00'}* (${inp.timezone || 'UTC+5.5'})
📍 জন্ম স্থান: *${inp.place || 'West Bengal'}*${defaultTimeNotice}${fallbackLocNotice}
🪐 *লগ্ন (Ascendant)*: *${v.lagna.signBn}* (${v.lagna.signEn} - ${v.lagna.degree} | অধিপতি: *${v.lagna.ruler}*)
🌙 *চন্দ্র রাশি (Moon Sign)*: *${v.moonRashi.signBn}* (${v.moonRashi.signEn} - ${v.moonRashi.degree} | অধিপতি: *${v.moonRashi.ruler}*)
☀️ *সূর্য রাশি (Sun Sign)*: *${v.sunSign?.signBn || ''}* (${v.sunSign?.signEn || ''})
⭐ *জন্ম নক্ষত্র (Nakshatra)*: *${v.nakshatra.nameBn}* (${v.nakshatra.nameEn} - পদ ${v.nakshatra.pada} | অধিপতি: *${v.nakshatra.lord}*)
📐 *অয়নাংশ*: *${v.ayanamsa}*

🪐 *নবগ্রহের অবস্থান ও বল (Planetary Dignity & Houses)*:
${planetList}

📊 *অষ্টকবর্গ শক্তি (Sarvashtakavarga - SAV)*:
• *সারসংক্ষেপ*: ${savSummary}

⏳ *বিংশোত্তরী দশা টাইমলাইন*:
• *জন্মকালীন দশা*: ${v.dasha?.birthBalance || 'N/A'}
• *বর্তমান মহাদশা*: *${curDasha}*
• *বর্তমান অন্তর্দশা*: *${curAntar}*

🔮 *দোষ ও বিশেষ যোগ বিচার*:
• *মাঙ্গলিক বিচার*: ${manglik}
• *কালসর্প যোগ*: ${kalsarpa}
• *শনির সাড়ে সাতি/ঢাইয়া*: ${sadheSati}

✨ *কুণ্ডলীতে প্রাপ্ত বিশেষ শুভ/অশুভ যোগ*:
${specialYogasList}

🌿 *স্বাস্থ্য ও আয়ুর্বেদিক ত্রিদোষ প্রকৃতি*:
• *প্রধান ধাতু*: *${v.healthTridosha?.primaryDosha || 'বাত'}*
• *পরামর্শ*: ${v.healthTridosha?.constitutionDesc || 'নিয়মিত স্বাস্থ্য সচেতনতা বজায় রাখুন।'}

💎 *প্রস্তাবিত বৈদিক প্রতিকার ও রত্ন*:
• *জীবন রত্ন (লগ্নেশ)*: *${v.remedies?.lifeStone?.gem || 'N/A'}* (${v.remedies?.lifeStone?.metal || ''}, ${v.remedies?.lifeStone?.finger || ''})
• *ভাগ্য রত্ন (ভাগ্যেস)*: *${v.remedies?.luckyStone?.gem || 'N/A'}*
• *রুদ্রাক্ষ*: *${v.remedies?.rudraksha || '৫ মুখী রুদ্রাক্ষ'}*
━━━━━━━━━━━━━━━━━━━━━
💡 _আপনার ক্যারিয়ার, বিবাহ, অর্থভাগ্য বা ভবিষ্যৎ পরিকল্পনা সম্পর্কে জানতে নিচে প্রশ্ন করুন!_`;
  }
}

module.exports = new AstrologyService();
