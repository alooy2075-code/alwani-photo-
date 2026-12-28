// طبقة الدفع — BenefitPay
// الوضع الحالي: يدوي (manual). الطلب يُسجَّل بحالة "pending" وينتظر تأكيد
// المالك لاستلام المبلغ عبر BenefitPay، ثم يُفتح التحميل.
//
// للربط الإلكتروني لاحقًا: احصل على حساب تاجر BenefitPay من بنكك،
// وضع المفاتيح في .env (انظر .env.example)، ثم نفّذ createPaymentSession
// حسب وثائق بوابة الدفع التي يزوّدك بها البنك/المزوّد، وفعّل
// PAYMENT_MODE=benefitpay. لا تضع أي مفاتيح حقيقية في الكود.

const MODE = process.env.PAYMENT_MODE || "manual";

function paymentConfig() {
  return {
    mode: MODE,
    benefitpayConfigured: Boolean(
      process.env.BENEFITPAY_MERCHANT_ID && process.env.BENEFITPAY_API_KEY
    ),
  };
}

// يُستدعى عند إنشاء طلب. في الوضع اليدوي لا يحدث دفع إلكتروني.
async function createPaymentSession(order) {
  if (MODE !== "benefitpay") {
    return {
      mode: "manual",
      status: "pending_owner_confirmation",
      instructions:
        "حوّل المبلغ عبر BenefitPay إلى رقم المصور، وسيؤكد الطلب ويفتح لك التحميل.",
    };
  }
  // TODO: استدعاء بوابة BenefitPay هنا بعد الحصول على مفاتيح التاجر ووثائق الربط.
  throw new Error("BenefitPay electronic payment is not configured yet");
}

module.exports = { paymentConfig, createPaymentSession };
