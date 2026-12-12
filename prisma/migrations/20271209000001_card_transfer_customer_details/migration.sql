-- درخواست کارت‌به‌کارت مدیر · مشخصات مشتری (دستور مالک ۲۰۲۶-۱۲-۰۹)
-- نام و نام خانوادگی و شماره تلفن از پاپاپ فروشنده اجباری میآید؛ شماره حساب اختیاری.
-- شماره کارت طبق دفتر آزمون ۴-۳۴ همچنان داخل «note» میماند (بدون ستون تازه).
ALTER TABLE "CardTransferRequest" ADD COLUMN "customerFullName" TEXT;
ALTER TABLE "CardTransferRequest" ADD COLUMN "customerPhone" TEXT;
ALTER TABLE "CardTransferRequest" ADD COLUMN "customerAccountNo" TEXT;
