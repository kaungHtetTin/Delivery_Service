<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::table('rider_settlements', function (Blueprint $table) {
            $table->decimal('expense_total', 12, 2)->default(0);
            $table->decimal('net_amount', 12, 2)->nullable();
            $table->uuid('request_key')->nullable()->unique();
            $table->string('request_hash', 64)->nullable();
        });
        Schema::create('rider_expenses', function (Blueprint $table) {
            $table->id();
            $table->foreignId('rider_id')->constrained()->restrictOnDelete();
            $table->uuid('request_key')->unique();
            $table->string('request_hash', 64);
            $table->date('expense_date');
            $table->string('category', 30);
            $table->string('description', 1000);
            $table->decimal('amount', 12, 2);
            $table->string('status', 20)->default('pending');
            $table->unsignedInteger('version')->default(0);
            $table->foreignId('reviewed_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamp('reviewed_at')->nullable();
            $table->string('review_note', 1000)->nullable();
            $table->foreignId('rider_settlement_id')->nullable()->constrained()->restrictOnDelete();
            $table->timestamps();
            $table->index(['rider_id', 'status', 'expense_date']);
        });
    }
    public function down(): void
    {
        Schema::dropIfExists('rider_expenses');
        Schema::table('rider_settlements', fn (Blueprint $table) => $table->dropColumn(['expense_total', 'net_amount', 'request_key', 'request_hash']));
    }
};
