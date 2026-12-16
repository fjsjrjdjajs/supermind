package main

import (
	"errors"
	"flag"
	"fmt"
	"strconv"
	"strings"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/model"
	"github.com/joho/godotenv"
)

// The operator must independently establish delivery. Neither an old hold
// nor a missing consume log proves that the provider did no work.
func walletCommand(args []string) (retErr error) {
	flags := flag.NewFlagSet("wallet", flag.ContinueOnError)
	action := flags.String("action", "list", "list, refund, charge, repair-log, list-topup-logs or repair-topup-log")
	id := flags.String("id", "", "reservation ID or numeric order ID for repair-topup-log")
	request := flags.String("request", "", "gateway request ID")
	offline := flags.Bool("offline", false, "confirm all gateway writers have stopped and all pending database writes have drained")
	operator := flags.String("operator", "", "operator identifier (no secrets)")
	evidence := flags.String("evidence", "", "external reconciliation reference (no secrets)")
	channelArg := flags.String("channel", "", "confirmed provider channel ID for a charge")
	amountArg := flags.String("amount", "", "confirmed charge in quota units")
	if err := flags.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return nil
		}
		return err
	}
	if flags.NArg() != 0 {
		return errors.New("unexpected wallet arguments")
	}
	var amount, channel int
	if *action != "list" && *action != "list-topup-logs" {
		if !*offline || *id == "" || *request == "" {
			return errors.New("stop all writers, then supply --offline, --id and --request")
		}
		if strings.TrimSpace(*operator) == "" || len(*operator) > 128 || strings.TrimSpace(*evidence) == "" || len(*evidence) > 255 {
			return errors.New("provide --operator and --evidence")
		}
		switch *action {
		case "charge":
			var err error
			amount, err = strconv.Atoi(*amountArg)
			if err != nil || amount <= 0 || amount > common.MaxQuota {
				return errors.New("provide a valid positive --amount")
			}
			channel, err = strconv.Atoi(*channelArg)
			if err != nil || channel <= 0 {
				return errors.New("provide a valid positive --channel")
			}
		case "refund", "repair-log", "repair-topup-log":
			if *amountArg != "" || *channelArg != "" {
				return errors.New("provide --amount and --channel only for a charge")
			}
		default:
			return errors.New("unknown wallet action")
		}
	}
	_ = godotenv.Load(".env")
	common.InitEnv()
	if err := model.OpenWalletDatabases(); err != nil {
		return err
	}
	defer func() { retErr = errors.Join(retErr, model.CloseDB()) }()
	if *action == "list-topup-logs" {
		rows, err := model.DB.Model(&model.TopUp{}).Select("id", "manual_log").Where("manual_log IS NOT NULL").Order("id").Rows()
		if err != nil {
			return err
		}
		defer func() { retErr = errors.Join(retErr, rows.Close()) }()
		for rows.Next() {
			var order model.TopUp
			if err := model.DB.ScanRows(rows, &order); err != nil {
				return err
			}
			rid, err := order.PendingManualLogRequest()
			if err != nil {
				return fmt.Errorf("invalid history for order %d: %w", order.Id, err)
			}
			if rid != "" {
				fmt.Println(common.GetJsonString(map[string]any{"id": order.Id, "request_id": rid}))
			}
		}
		return rows.Err()
	}
	if *action == "repair-topup-log" {
		orderID, err := strconv.Atoi(*id)
		if err != nil || orderID <= 0 {
			return errors.New("provide a positive order ID")
		}
		return model.RepairManualTopUpLog(orderID, *request, *operator, *evidence)
	}
	if *action == "list" && *id == "" {
		rows, err := model.UnresolvedWalletReservations().Order("created_at, id").Rows()
		if err != nil {
			return err
		}
		defer func() { retErr = errors.Join(retErr, rows.Close()) }()
		for rows.Next() {
			var r model.WalletReservation
			if err := model.DB.ScanRows(rows, &r); err != nil {
				return err
			}
			fmt.Println(common.GetJsonString(r))
		}
		return rows.Err()
	}
	var r model.WalletReservation
	lookup := func() error {
		if err := model.DB.Where("id = ?", *id).Take(&r).Error; err != nil {
			return err
		}
		if r.ID != *id || (*action != "list" && r.RequestID != *request) {
			return model.ErrWalletConflict
		}
		return nil
	}
	if err := lookup(); err != nil {
		return err
	}
	if *action == "list" {
		fmt.Println(common.GetJsonString(r))
		return nil
	}
	if *action != "repair-log" {
		if err := common.InitRedisClient(); err != nil {
			return err
		}
		var token model.Token
		if r.TokenID != 0 && common.RedisEnabled {
			if err := model.DB.Unscoped().Select("key").Where("id = ? AND user_id = ?", r.TokenID, r.UserID).Take(&token).Error; err != nil {
				return err
			}
		}
		out := model.WalletOutcome{Refund: *action == "refund", ChannelID: r.ChannelID, Operator: *operator, Evidence: *evidence}
		if !out.Refund {
			out.ChannelID = channel
			out.Actual = amount
			out.CountRequest = true
		}
		if err := r.Finish(out, token.Key); err != nil {
			return err
		}
		if err := lookup(); err != nil {
			return err
		}
	}
	if r.LogPending {
		r.LogOperator, r.LogEvidence = *operator, *evidence
		if err := r.WriteLog(nil); err != nil {
			return fmt.Errorf("wallet decision committed, log pending: %w", err)
		}
		if err := lookup(); err != nil {
			return err
		}
	} else if *action == "repair-log" && r.State != model.WalletSettled {
		return model.ErrWalletConflict
	}
	fmt.Println(common.GetJsonString(r))
	return nil
}
