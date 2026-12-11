-- Desechables para llevar / a domicilio.
ALTER TABLE "BusinessSettings" ADD COLUMN "packagingEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Category" ADD COLUMN "packagingPrice" DECIMAL(10,2);
ALTER TABLE "Product" ADD COLUMN "packagingPrice" DECIMAL(10,2);
ALTER TABLE "Order" ADD COLUMN "packagingFee" DECIMAL(10,2) NOT NULL DEFAULT 0;
ALTER TABLE "Order" ADD COLUMN "packagingWaived" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "OrderItem" ADD COLUMN "packagingUnitPrice" DECIMAL(10,2) NOT NULL DEFAULT 0;
