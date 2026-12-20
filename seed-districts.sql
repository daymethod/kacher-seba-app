CREATE TABLE IF NOT EXISTS districts(id INTEGER PRIMARY KEY,name_bn TEXT UNIQUE,name_en TEXT);
INSERT OR IGNORE INTO districts(name_bn,name_en) VALUES
('ঢাকা','Dhaka'),('গাজীপুর','Gazipur'),('নারায়ণগঞ্জ','Narayanganj'),('টাঙ্গাইল','Tangail'),('কিশোরগঞ্জ','Kishoreganj'),('মানিকগঞ্জ','Manikganj'),('মুন্সীগঞ্জ','Munshiganj'),('নরসিংদী','Narsingdi'),('রাজবাড়ী','Rajbari'),('শরীয়তপুর','Shariatpur'),('মাদারীপুর','Madaripur'),('গোপালগঞ্জ','Gopalganj'),('ফরিদপুর','Faridpur'),
('চট্টগ্রাম','Chattogram'),('কুমিল্লা','Cumilla'),('কক্সবাজার','Cox''s Bazar'),('ফেনী','Feni'),('ব্রাহ্মণবাড়িয়া','Brahmanbaria'),('রাঙ্গামাটি','Rangamati'),('নোয়াখালী','Noakhali'),('চাঁদপুর','Chandpur'),('লক্ষ্মীপুর','Lakshmipur'),('খাগড়াছড়ি','Khagrachhari'),('বান্দরবান','Bandarban'),
('রাজশাহী','Rajshahi'),('সিরাজগঞ্জ','Sirajganj'),('পাবনা','Pabna'),('বগুড়া','Bogura'),('নাটোর','Natore'),('জয়পুরহাট','Joypurhat'),('চাঁপাইনবাবগঞ্জ','Chapainawabganj'),('নওগাঁ','Naogaon'),
('খুলনা','Khulna'),('যশোর','Jashore'),('সাতক্ষীরা','Satkhira'),('মেহেরপুর','Meherpur'),('নড়াইল','Narail'),('চুয়াডাঙ্গা','Chuadanga'),('কুষ্টিয়া','Kushtia'),('মাগুরা','Magura'),('বাগেরহাট','Bagerhat'),('ঝিনাইদহ','Jhenaidah'),
('বরিশাল','Barishal'),('ঝালকাঠি','Jhalokati'),('পটুয়াখালী','Patuakhali'),('পিরোজপুর','Pirojpur'),('ভোলা','Bhola'),('বরগুনা','Barguna'),
('সিলেট','Sylhet'),('মৌলভীবাজার','Moulvibazar'),('হবিগঞ্জ','Habiganj'),('সুনামগঞ্জ','Sunamganj'),
('রংপুর','Rangpur'),('পঞ্চগড়','Panchagarh'),('দিনাজপুর','Dinajpur'),('লালমনিরহাট','Lalmonirhat'),('নীলফামারী','Nilphamari'),('গাইবান্ধা','Gaibandha'),('ঠাকুরগাঁও','Thakurgaon'),('কুড়িগ্রাম','Kurigram'),
('ময়মনসিংহ','Mymensingh'),('শেরপুর','Sherpur'),('জামালপুর','Jamalpur'),('নেত্রকোণা','Netrokona');
