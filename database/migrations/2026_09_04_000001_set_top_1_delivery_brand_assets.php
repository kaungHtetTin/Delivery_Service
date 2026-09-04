<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        DB::table('system_settings')
            ->where('key', 'app_icon')
            ->where(function ($query) {
                $query->whereNull('value')->orWhere('value', '');
            })
            ->update(['value' => '/top-1-delivery-logo.png']);

        DB::table('system_settings')
            ->where('key', 'favicon')
            ->where(function ($query) {
                $query->whereNull('value')->orWhere('value', '');
            })
            ->update(['value' => '/favicon-64.png']);
    }

    public function down(): void
    {
        DB::table('system_settings')
            ->where('key', 'app_icon')
            ->where('value', '/top-1-delivery-logo.png')
            ->update(['value' => '']);

        DB::table('system_settings')
            ->where('key', 'favicon')
            ->where('value', '/favicon-64.png')
            ->update(['value' => '']);
    }
};
