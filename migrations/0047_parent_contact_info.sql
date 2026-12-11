-- Additive contact metadata. A phone number is not verified and never grants access.
ALTER TABLE parent_accounts ADD COLUMN phone_number TEXT CHECK(phone_number IS NULL OR (length(phone_number)=13 AND substr(phone_number,1,4)='+998' AND substr(phone_number,5) NOT GLOB '*[^0-9]*'));
