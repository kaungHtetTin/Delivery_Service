<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::table('delivery_orders', function (Blueprint $table) {
            // Informational only: split orders have independent lifecycles.
            $table->string('split_from_code', 50)->nullable()->index();
        });
        Schema::create('order_split_requests', function (Blueprint $table) {
            $table->id();
            $table->uuid('request_key')->unique();
            $table->unsignedBigInteger('order_id');
            $table->unsignedBigInteger('actor_id');
            $table->string('payload_hash', 64);
            $table->json('order_ids');
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('order_split_requests');
        Schema::table('delivery_orders', fn (Blueprint $table) => $table->dropColumn('split_from_code'));
    }
};
