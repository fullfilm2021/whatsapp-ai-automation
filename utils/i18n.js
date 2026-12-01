/**
 * Multi-Language Internationalization (i18n) Utility
 */

const translations = {
  en: {
    welcome: "Welcome to WhatsApp REST API Platform",
    auth_failed: "Authentication failed. Invalid token or API key.",
    session_connected: "Session connected successfully.",
    session_disconnected: "Session disconnected.",
    msg_sent: "Message queued and sent successfully.",
    msg_failed: "Failed to send message.",
    invalid_jid: "Invalid WhatsApp phone number or JID.",
    rate_limited: "Too many requests. Please wait and try again."
  },
  es: {
    welcome: "Bienvenido a la plataforma de API REST de WhatsApp",
    auth_failed: "Autenticación fallida. Token o clave API no válida.",
    session_connected: "Sesión conectada con éxito.",
    session_disconnected: "Sesión desconectada.",
    msg_sent: "Mensaje en cola y enviado con éxito.",
    msg_failed: "Error al enviar el mensaje.",
    invalid_jid: "Número de teléfono de WhatsApp o JID no válido.",
    rate_limited: "Demasiadas solicitudes. Por favor espere e intente de nuevo."
  },
  pt: {
    welcome: "Bem-vindo à Plataforma de API REST do WhatsApp",
    auth_failed: "Falha na autenticação. Token ou chave de API inválida.",
    session_connected: "Sessão conectada com sucesso.",
    session_disconnected: "Sessão desconectada.",
    msg_sent: "Mensagem na fila e enviada com sucesso.",
    msg_failed: "Falha ao enviar mensagem.",
    invalid_jid: "Número de telefone do WhatsApp ou JID inválido.",
    rate_limited: "Muitas requisições. Por favor, aguarde e tente novamente."
  },
  id: {
    welcome: "Selamat datang di Platform API REST WhatsApp",
    auth_failed: "Autentikasi gagal. Token atau kunci API tidak valid.",
    session_connected: "Sesi berhasil terhubung.",
    session_disconnected: "Sesi terputus.",
    msg_sent: "Pesan berhasil dimasukkan ke antrean dan dikirim.",
    msg_failed: "Gagal mengirim pesan.",
    invalid_jid: "Nomor telepon WhatsApp atau JID tidak valid.",
    rate_limited: "Tercapai batas permintaan. Silakan tunggu dan coba lagi."
  },
  hi: {
    welcome: "WhatsApp REST API प्लेटफॉर्म में आपका स्वागत है",
    auth_failed: "प्रमाणीकरण विफल। अमान्य टोकन या API कुंजी।",
    session_connected: "सत्र सफलतापूर्वक कनेक्ट हो गया।",
    session_disconnected: "सत्र डिस्कनेक्ट हो गया।",
    msg_sent: "संदेश सफलतापूर्वक कतारबद्ध और भेजा गया।",
    msg_failed: "संदेश भेजने में विफल।",
    invalid_jid: "अमान्य WhatsApp फोन नंबर या JID।",
    rate_limited: "अत्यधिक अनुरोध। कृपया प्रतीक्षा करें और पुनः प्रयास करें।"
  }
};

function t(key, lang = 'en') {
  const dictionary = translations[lang] || translations['en'];
  return dictionary[key] || translations['en'][key] || key;
}

module.exports = {
  t,
  translations
};
