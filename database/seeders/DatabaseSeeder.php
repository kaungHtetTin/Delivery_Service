<?php

namespace Database\Seeders;

use Illuminate\Database\Seeder;

class DatabaseSeeder extends Seeder
{
    /**
     * Seed the application's database.
     *
     * @return void
     */
    public function run()
    {
        $this->call([
            SystemSeeder::class,
            FinanceCategorySeeder::class,

            // Demo accounts are opt-in. Run this seeder explicitly when needed:
            // php artisan db:seed --class=DeliveryDemoSeeder
            // DeliveryDemoSeeder::class,
        ]);
    }
}
