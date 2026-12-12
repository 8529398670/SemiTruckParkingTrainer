// The Play screen: Rig Trainer itself.
//
// The game is the plain scripts in static/js/rig/ (they share one global,
// window.STP), kept close to the stand-alone version. This is the one file
// app.js knows about: it waits for the account's progress, puts the yard
// names and briefs from language.yaml on the levels, and starts the game.
const Rig = {
  async init( me ) {
    const S = window.STP;
    Dom.show( Dom.get( "rig-play" ) , true );
    S.scen.applyText( ( key ) => I18n.get( key ) );
    // Opened through a view link: the stars are shown, nothing is playable.
    S.viewing = Boolean( me.viewing );
    await S.store.load( me );
    S.App.init();
  },
};
