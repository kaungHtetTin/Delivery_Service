<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('system_settings')) {
            return;
        }

        DB::table('system_settings')
            ->where('key', 'app_name')
            ->where('value', json_encode('Top One Delivery'))
            ->update([
                'value' => json_encode('Top 1 Delivery'),
                'updated_at' => now(),
            ]);
    }

    public function down(): void
    {
        if (! Schema::hasTable('system_settings')) {
            return;
        }

        DB::table('system_settings')
            ->where('key', 'app_name')
            ->where('value', json_encode('Top 1 Delivery'))
            ->update([
                'value' => json_encode('Top One Delivery'),
                'updated_at' => now(),
            ]);
    }
};
