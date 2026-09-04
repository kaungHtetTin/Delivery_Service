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

        $settingExists = DB::table('system_settings')->where('key', 'app_name')->exists();

        if (! $settingExists) {
            DB::table('system_settings')->insert([
                'key' => 'app_name',
                'value' => json_encode('Top 1 Delivery'),
                'group' => 'branding',
                'description' => 'Application display name.',
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            return;
        }

        DB::table('system_settings')
            ->where('key', 'app_name')
            ->whereIn('value', [json_encode('FlowDrop'), json_encode('FlowDrop Delivery')])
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
            ->where('value', json_encode('Top One Delivery'))
            ->update([
                'value' => json_encode('FlowDrop Delivery'),
                'updated_at' => now(),
            ]);
    }
};
