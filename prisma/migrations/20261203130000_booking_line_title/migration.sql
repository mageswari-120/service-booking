-- Booking: the order line's name (what the customer saw at checkout).
ALTER TABLE "Booking" ADD COLUMN "lineTitle" TEXT;

-- Services named from the variant picker kept Shopify's placeholder
-- ("Bash Panic Mascara - Default Title"); checkout shows just the product.
UPDATE "Service"
SET "title" = regexp_replace("title", '\s+-\s+Default Title$', '', 'i')
WHERE "title" ~* '\s+-\s+Default Title$';
