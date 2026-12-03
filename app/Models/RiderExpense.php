<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class RiderExpense extends Model
{
    public const CATEGORIES = ['fuel', 'maintenance', 'parking', 'other'];
    protected $guarded = ['id'];
    protected $hidden = ['request_key', 'request_hash'];
    protected $casts = ['amount' => 'decimal:2', 'expense_date' => 'date:Y-m-d', 'reviewed_at' => 'datetime', 'version' => 'integer'];
    public function rider() { return $this->belongsTo(Rider::class); }
    public function reviewer() { return $this->belongsTo(User::class, 'reviewed_by'); }
    public function settlement() { return $this->belongsTo(RiderSettlement::class, 'rider_settlement_id'); }
}
