<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::table('delivery_orders', fn (Blueprint $table) => $table->unsignedInteger('split_version')->default(0));
    }
    public function down(): void
    {
        Schema::table('delivery_orders', fn (Blueprint $table) => $table->dropColumn('split_version'));
    }
};
